/**
 * Agent 4 — boucle de résultats (phase 4b) : les étapes atteintes par chaque lead Meta (reçu,
 * qualifié, devis validé, signé) sont renvoyées à Meta par l'API Conversions pour le CRM
 * (`lib/meta/capi`), pour que Meta apprenne quels leads deviennent des clients. SPEC : envoyer
 * les événements même sous le volume d'optimisation (200 leads par mois) pour accumuler l'historique.
 *
 * - Une ligne `capi_events` par lead et par étape, écrite APRÈS l'envoi (ou avec la raison de
 *   l'abandon) : une étape n'est jamais renvoyée ; `event_id` déterministe en plus côté Meta.
 * - Étapes plus vieilles que 7 jours (refusées par Meta) : notées « ignorée », jamais envoyées.
 * - Mode simulation, agent arrêté, pixel ou jeton absent : rien n'est envoyé ni noté (les étapes
 *   récentes partiront quand l'envoi sera ouvert).
 */
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { capiEvents, leads, quotes } from "@/db/schema";
import type { Db } from "@/db/types";
import { getAgentControl } from "@/lib/agents/control";
import { logAgentRun } from "@/lib/agents/runs";
import { CAPI_MAX_AGE_SECONDS, CRM_STAGE_ORDER, isValidMetaLeadId, type CrmStage, type MetaCapiClient } from "@/lib/meta/capi";
import { MetaPermissionError } from "@/lib/meta/graph";
import { notifyOwners, type TelegramClient, type WhatsAppClient } from "@/lib/notify";
import { getSetting } from "@/lib/settings";
import { PUB_AGENT, localDate, markerExists } from "./monitor";

export type ConversionsDeps = {
  db: Db;
  capi: MetaCapiClient;
  capiConfigured: boolean;
  telegram: TelegramClient;
  /** Alertes internes par WhatsApp (absent dans les tests : Telegram seulement). */
  whatsapp?: WhatsAppClient;
  appUrl: string;
  now: () => Date;
  reportError: (err: unknown, context: Record<string, unknown>) => void;
};

export type ConversionsResult =
  | { status: "arrete" | "non_configure" | "simulation" }
  | { status: "erreur_acces"; message: string }
  | { status: "ok"; sent: number; rejected: number; ignored: number };

/** Marge sous la limite de 7 jours de Meta (horloges, délai d'envoi). */
const AGE_MARGIN_SECONDS = 3600;
const MAX_LEADS_PER_RUN = 200;

function seconds(d: Date): number {
  return Math.floor(d.getTime() / 1000);
}

type StageTimes = Partial<Record<CrmStage, Date>>;

export function stageTimes(lead: { receivedAt: Date; qualifiedAt: Date | null; status: string; closedAt: Date | null; validatedAt: Date | null }): StageTimes {
  const t: StageTimes = { recu: lead.receivedAt };
  if (lead.qualifiedAt) t.qualifie = lead.qualifiedAt;
  if (lead.validatedAt) t.devis_valide = lead.validatedAt;
  if (lead.status === "signe" && lead.closedAt) t.signe = lead.closedAt;
  return t;
}

export async function runCrmConversions(deps: ConversionsDeps): Promise<ConversionsResult> {
  const now = deps.now();
  const control = await getAgentControl(deps.db, PUB_AGENT, now);
  if (!control.enabled) return { status: "arrete" };
  const { pixelId } = await getSetting(deps.db, "publicite");
  if (!pixelId || !deps.capiConfigured) return { status: "non_configure" };
  if (control.simulation) return { status: "simulation" };

  const nowSec = seconds(now);
  const since = new Date((nowSec - CAPI_MAX_AGE_SECONDS) * 1000);
  const validatedAt = sql<Date | null>`(select min(q.validated_at) from quotes q where q.lead_id = "leads"."id" and q.number is not null)`.mapWith(quotes.validatedAt);
  const candidates = await deps.db
    .select({
      id: leads.id,
      metaLeadId: leads.sourceRef,
      receivedAt: leads.receivedAt,
      qualifiedAt: leads.qualifiedAt,
      status: leads.status,
      closedAt: leads.closedAt,
      validatedAt,
    })
    .from(leads)
    .where(
      and(
        eq(leads.source, "meta_lead_ads"),
        // Seulement les leads avec une étape possible dans les 7 derniers jours.
        sql`greatest(${leads.receivedAt}, ${leads.qualifiedAt}, ${leads.closedAt}, (select max(q.validated_at) from quotes q where q.lead_id = ${leads.id})) >= ${since.toISOString()}::timestamptz`,
      ),
    )
    .limit(MAX_LEADS_PER_RUN);
  if (candidates.length === 0) return { status: "ok", sent: 0, rejected: 0, ignored: 0 };

  const done = await deps.db
    .select({ leadId: capiEvents.leadId, stage: capiEvents.stage })
    .from(capiEvents)
    .where(inArray(capiEvents.leadId, candidates.map((c) => c.id)));
  const already = new Set(done.map((d) => `${d.leadId}:${d.stage}`));

  let sent = 0;
  let rejected = 0;
  let ignored = 0;
  for (const lead of candidates) {
    const times = stageTimes(lead);
    for (const stage of CRM_STAGE_ORDER) {
      const at = times[stage];
      if (!at || already.has(`${lead.id}:${stage}`)) continue;
      const record = (values: { sentAt?: Date; response: Record<string, unknown> }) =>
        deps.db.insert(capiEvents).values({ leadId: lead.id, metaLeadId: lead.metaLeadId, stage, ...values }).onConflictDoNothing();

      if (!isValidMetaLeadId(lead.metaLeadId)) {
        await record({ response: { ignore: "identifiant Meta invalide" } });
        ignored += 1;
        continue;
      }
      // Après la création du lead, jamais dans le futur.
      const eventTime = Math.min(nowSec, Math.max(seconds(at), seconds(lead.receivedAt) + 1));
      if (nowSec - eventTime > CAPI_MAX_AGE_SECONDS - AGE_MARGIN_SECONDS) {
        await record({ response: { ignore: "plus de 7 jours" } });
        ignored += 1;
        continue;
      }
      try {
        const result = await deps.capi.sendCrmEvent(pixelId, { eventId: `crm-${lead.id}-${stage}`, stage, eventTime, metaLeadId: lead.metaLeadId });
        if (result.ok) {
          await record({ sentAt: deps.now(), response: result.response });
          sent += 1;
        } else {
          await record({ response: { rejet: result.rejected } });
          rejected += 1;
        }
      } catch (err) {
        if (!(err instanceof MetaPermissionError)) throw err; // passager : l'étape repartira
        const key = `capi:${localDate(now, (await getSetting(deps.db, "horaires")).fuseau)}`;
        if (!(await markerExists(deps.db, "erreur", key))) {
          await logAgentRun(deps.db, { agent: PUB_AGENT, step: "erreur", input: { cle: key }, status: "erreur", error: err.message });
          await notifyOwners({ db: deps.db, telegram: deps.telegram, whatsapp: deps.whatsapp, appUrl: deps.appUrl, reportError: deps.reportError }, { kind: "erreur_agent", path: "/agents" });
        }
        return { status: "erreur_acces", message: err.message };
      }
    }
  }
  return { status: "ok", sent, rejected, ignored };
}

/** Étapes déjà envoyées, par étape (écran Publicité). */
export async function capiSummary(db: Db, since: Date): Promise<Record<CrmStage, number>> {
  const rows = await db
    .select({ stage: capiEvents.stage, n: sql<number>`count(*)` })
    .from(capiEvents)
    .where(and(gte(capiEvents.sentAt, since)))
    .groupBy(capiEvents.stage);
  const out = Object.fromEntries(CRM_STAGE_ORDER.map((s) => [s, 0])) as Record<CrmStage, number>;
  for (const r of rows) if ((CRM_STAGE_ORDER as readonly string[]).includes(r.stage)) out[r.stage as CrmStage] = Number(r.n);
  return out;
}
