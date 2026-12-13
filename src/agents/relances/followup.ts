/**
 * Agent 3 — relances des devis envoyés (SPEC « Agent 3 ») : J+2, J+7 et J+14 après l'envoi ; à
 * J+14 sans réponse, « dernier appel » pour l'équipe ; à J+30, demande « perdue », motif « sans
 * réponse ». Arrêt immédiat dès que le statut de la demande change, qu'une note d'appel est
 * ajoutée, que le client répond (message entrant) ou s'oppose aux messages.
 *
 * Pas d'attente de 30 jours dans Inngest : une vérification horaire (functions.ts) appelle
 * `runQuoteFollowUp` pour chaque devis envoyé. Chaque étape est marquée UNE fois (événement
 * `relance_devis`, réf. `quote:<id>:<étape>`) et chaque message a sa clé d'idempotence : une
 * vérification rejouée ou rapprochée ne renvoie jamais une relance déjà partie. Si plusieurs
 * étapes sont dues d'un coup (agent rallumé après une pause), seule la plus récente est faite.
 */
import { and, asc, eq, gt, gte, inArray, lte, sql } from "drizzle-orm";
import { hasLeadEvent } from "@/agents/collecte/journal";
import { contacts, leadEvents, leads, messages, quotes } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { getAgentControl } from "@/lib/agents";
import { APPOINTMENT_EVENT_TYPES, hasUpcomingAppointment } from "@/lib/agenda";
import { changeLeadStatus, recordLeadEvent } from "@/lib/crm";
import { chooseChannel, sendTemplatedMessage, type SendOutcome } from "@/lib/messaging";
import { sanitizeFirstName } from "@/lib/messaging/sanitize";
import { notifyOwners, type InternalNotification } from "@/lib/notify";
import { getSetting } from "@/lib/settings";
import { RELANCES_ACTOR, RELANCES_AGENT, type FollowUpResult, type RelancesDeps } from "./types";

const DAY_MS = 86_400_000;

export const FOLLOW_UP_STAGES = [
  { key: "j2", days: 2, template: "relance_devis_1" },
  { key: "j7", days: 7, template: "relance_devis_2" },
  { key: "j14", days: 14, template: "relance_devis_3", lastCall: true },
  { key: "j30", days: 30, close: true },
] as const;
export type FollowUpStage = (typeof FOLLOW_UP_STAGES)[number];

export const RELANCES_EVENT_TYPES = {
  etape: "relance_devis",
  arret: "relances_arretees",
  dernierAppel: "dernier_appel",
  notification: "notification_equipe",
} as const;

/** Au-delà, un devis envoyé n'est plus suivi (les relances sont finies depuis longtemps). */
export const FOLLOW_UP_WINDOW_DAYS = 35;

export function followUpMessageKey(quoteId: string, stage: string): string {
  return `relance:${quoteId}:${stage}`;
}

async function recordOnce(db: DbOrTx, leadId: string, type: string, ref: string, data: Record<string, unknown> = {}): Promise<boolean> {
  if (await hasLeadEvent(db, leadId, type, ref)) return false;
  await recordLeadEvent(db, { leadId, type, data: { ...data, ref }, ...RELANCES_ACTOR });
  return true;
}

async function notifyOnce(deps: RelancesDeps, leadId: string, ref: string, notification: InternalNotification): Promise<void> {
  if (await hasLeadEvent(deps.db, leadId, RELANCES_EVENT_TYPES.notification, ref)) return;
  const result = await notifyOwners({ db: deps.db, telegram: deps.telegram, whatsapp: deps.whatsapp, appUrl: deps.appUrl, reportError: deps.reportError }, notification);
  await recordLeadEvent(deps.db, {
    leadId,
    type: RELANCES_EVENT_TYPES.notification,
    data: { ref, kind: notification.kind, envoyees: result.sent, echecs: result.failed },
    ...RELANCES_ACTOR,
  });
}

/** Date du (premier) envoi réel du devis au client ; null s'il n'est jamais parti. */
export async function quoteSentAt(db: DbOrTx, leadId: string, quoteId: string): Promise<Date | null> {
  const [row] = await db
    .select({ at: leadEvents.createdAt })
    .from(leadEvents)
    .where(and(eq(leadEvents.leadId, leadId), eq(leadEvents.type, "devis_envoye"), sql`${leadEvents.data}->>'quoteId' = ${quoteId}`))
    .orderBy(asc(leadEvents.createdAt))
    .limit(1);
  return row?.at ?? null;
}

/** Devis envoyés à suivre : statut « envoyé », envoyés depuis 2 à 35 jours, relances ni arrêtées ni finies. */
export async function findQuotesToFollowUp(deps: { db: DbOrTx; now: () => Date }, limit = 100): Promise<string[]> {
  const now = deps.now().getTime();
  const rows = await deps.db
    .select({ quoteId: quotes.id, leadId: quotes.leadId })
    .from(quotes)
    .innerJoin(leadEvents, and(eq(leadEvents.leadId, quotes.leadId), eq(leadEvents.type, "devis_envoye"), sql`${leadEvents.data}->>'quoteId' = ${quotes.id}::text`))
    .where(
      and(
        eq(quotes.status, "envoye"),
        gte(leadEvents.createdAt, new Date(now - FOLLOW_UP_WINDOW_DAYS * DAY_MS)),
        lte(leadEvents.createdAt, new Date(now - FOLLOW_UP_STAGES[0].days * DAY_MS)),
        sql`not exists (select 1 from lead_events s where s.lead_id = ${quotes.leadId} and s.type = ${RELANCES_EVENT_TYPES.arret} and s.data->>'ref' = 'quote:' || ${quotes.id}::text)`,
      ),
    )
    .limit(limit);
  return [...new Set(rows.map((r) => r.quoteId))];
}

/**
 * Raison d'arrêter les relances (un signe du client ou de l'équipe depuis l'envoi), ou null.
 * Un rendez-vous noté dans l'agenda après l'envoi compte comme un appel : l'équipe a la main.
 */
async function stopReason(
  db: DbOrTx,
  p: { quoteStatus: string; leadId: string; contactId: string; opposed: boolean; sentAt: Date },
): Promise<string | null> {
  if (p.quoteStatus !== "envoye") return `devis_${p.quoteStatus}`;
  if (p.opposed) return "opposition";
  const [event] = await db
    .select({ type: leadEvents.type, actorId: leadEvents.actorId })
    .from(leadEvents)
    .where(
      and(
        eq(leadEvents.leadId, p.leadId),
        inArray(leadEvents.type, ["statut_change", "note_appel", APPOINTMENT_EVENT_TYPES.planifie]),
        gt(leadEvents.createdAt, p.sentAt),
      ),
    )
    .limit(1);
  if (event) return event.type === "note_appel" ? "appel" : event.type === APPOINTMENT_EVENT_TYPES.planifie ? "rendez_vous" : "statut_change";
  const [reply] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.contactId, p.contactId), eq(messages.direction, "entrant"), gt(messages.createdAt, p.sentAt)))
    .limit(1);
  return reply ? "reponse_client" : null;
}

function stageRef(quoteId: string, stage: string): string {
  return `quote:${quoteId}:${stage}`;
}

async function sendStageMessage(
  deps: RelancesDeps,
  ctx: { quoteId: string; number: string; lead: { id: string; service: string | null }; contact: { id: string; firstName: string | null; email: string | null; phoneE164: string | null } },
  stage: FollowUpStage & { template: string },
): Promise<{ kind: "deferred" } | { kind: "unreachable" } | { kind: "outcome"; outcome: SendOutcome }> {
  const key = followUpMessageKey(ctx.quoteId, stage.key);
  const [existing] = await deps.db.select({ id: messages.id, channel: messages.channel }).from(messages).where(eq(messages.idempotencyKey, key)).limit(1);
  let channel: "email" | "sms";
  if (existing) {
    channel = existing.channel === "sms" ? "sms" : "email";
  } else {
    const horaires = await getSetting(deps.db, "horaires");
    const choice = chooseChannel(ctx.contact, { preferred: "email", smsStart: horaires.smsDebut, smsEnd: horaires.smsFin, timezone: horaires.fuseau }, deps.now());
    if (!choice) return { kind: "unreachable" };
    if (choice.notBefore && choice.notBefore.getTime() > deps.now().getTime()) return { kind: "deferred" };
    channel = choice.channel;
  }
  const outcome = await sendTemplatedMessage(deps.messaging, {
    sentBy: RELANCES_AGENT,
    agent: RELANCES_AGENT,
    leadId: ctx.lead.id,
    contactId: ctx.contact.id,
    templateKey: stage.template,
    channel,
    variables: { prenom: sanitizeFirstName(ctx.contact.firstName) ?? "", numero_devis: ctx.number },
    idempotencyKey: key,
    purpose: "relance",
  });
  return { kind: "outcome", outcome };
}

export async function runQuoteFollowUp(deps: RelancesDeps, quoteId: string): Promise<FollowUpResult> {
  const { db } = deps;
  const [row] = await db
    .select({ quote: quotes, lead: leads, contact: contacts })
    .from(quotes)
    .innerJoin(leads, eq(leads.id, quotes.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(quotes.id, quoteId))
    .limit(1);
  if (!row) return { status: "pas_envoye" };
  const { quote, lead, contact } = row;
  const sentAt = await quoteSentAt(db, lead.id, quote.id);
  if (!sentAt || !quote.number) return { status: "pas_envoye" };
  if (await hasLeadEvent(db, lead.id, RELANCES_EVENT_TYPES.arret, `quote:${quote.id}`)) return { status: "arrete" };
  if (await hasLeadEvent(db, lead.id, RELANCES_EVENT_TYPES.etape, stageRef(quote.id, "j30"))) return { status: "termine" };

  const reason = await stopReason(db, { quoteStatus: quote.status, leadId: lead.id, contactId: contact.id, opposed: contact.oppositionAt !== null, sentAt });
  if (reason) {
    await recordOnce(db, lead.id, RELANCES_EVENT_TYPES.arret, `quote:${quote.id}`, { quoteId: quote.id, motif: reason });
    return { status: "arrete", reason };
  }

  const now = deps.now();
  const control = await getAgentControl(db, RELANCES_AGENT, now);
  if (!control.canRun) return { status: "agent_arrete" };
  // Lecture de l'agenda : un client qui a déjà un rendez-vous prévu n'est pas relancé d'ici là.
  if (await hasUpcomingAppointment(db, lead.id, now)) return { status: "rendez_vous_prevu" };

  const elapsedDays = (now.getTime() - sentAt.getTime()) / DAY_MS;
  const due = FOLLOW_UP_STAGES.filter((s) => s.days <= elapsedDays);
  if (due.length === 0) return { status: "rien_a_faire" };
  const latest = due[due.length - 1];
  if (await hasLeadEvent(db, lead.id, RELANCES_EVENT_TYPES.etape, stageRef(quote.id, latest.key))) return { status: "rien_a_faire" };
  // Étapes plus anciennes jamais faites (agent éteint entre-temps) : sautées, pas rattrapées.
  for (const skipped of due.slice(0, -1)) {
    await recordOnce(db, lead.id, RELANCES_EVENT_TYPES.etape, stageRef(quote.id, skipped.key), { quoteId: quote.id, etape: skipped.key, sautee: true });
  }

  if ("close" in latest) {
    await db.transaction(async (tx) => {
      const [current] = await tx.select({ status: leads.status }).from(leads).where(eq(leads.id, lead.id)).limit(1).for("update");
      if (current && current.status !== "perdu" && current.status !== "signe" && current.status !== "rejete") {
        await changeLeadStatus(tx, {
          leadId: lead.id,
          to: "perdu",
          lossReason: "sans_reponse",
          detail: `Sans réponse ${latest.days} jours après l'envoi du devis ${quote.number}.`,
          ...RELANCES_ACTOR,
          now,
        });
      }
      await tx.update(quotes).set({ status: "perdu", lossReason: "sans_reponse", updatedAt: now }).where(and(eq(quotes.id, quote.id), eq(quotes.status, "envoye")));
      await recordOnce(tx, lead.id, RELANCES_EVENT_TYPES.etape, stageRef(quote.id, latest.key), { quoteId: quote.id, etape: latest.key, cloture: true });
    });
    return { status: "fait", stage: latest.key };
  }

  const sent = await sendStageMessage(deps, { quoteId: quote.id, number: quote.number, lead, contact }, latest);
  if (sent.kind === "deferred") return { status: "differe", stage: latest.key };
  if (sent.kind === "unreachable") {
    await recordOnce(db, lead.id, RELANCES_EVENT_TYPES.arret, `quote:${quote.id}`, { quoteId: quote.id, motif: "injoignable" });
    return { status: "arrete", reason: "injoignable" };
  }
  const { outcome } = sent;
  if (outcome.status === "bloque") {
    await recordOnce(db, lead.id, RELANCES_EVENT_TYPES.arret, `quote:${quote.id}`, { quoteId: quote.id, motif: outcome.detail ?? "bloque", messageId: outcome.messageId });
    return { status: "arrete", reason: outcome.detail ?? "bloque" };
  }
  if (outcome.status === "en_file") return { status: "differe", stage: latest.key };

  await recordOnce(db, lead.id, RELANCES_EVENT_TYPES.etape, stageRef(quote.id, latest.key), {
    quoteId: quote.id,
    etape: latest.key,
    messageId: outcome.messageId,
    statut: outcome.status,
  });
  if (outcome.status === "en_attente_validation") {
    await notifyOnce(deps, lead.id, `validation:${outcome.messageId}`, { kind: "validation_requise", firstName: contact.firstName, service: lead.service, path: "/a-valider" });
  }
  if ("lastCall" in latest) {
    await recordOnce(db, lead.id, RELANCES_EVENT_TYPES.dernierAppel, `quote:${quote.id}`, { quoteId: quote.id });
    await notifyOnce(deps, lead.id, `dernier_appel:${quote.id}`, {
      kind: "dernier_appel",
      firstName: contact.firstName,
      service: lead.service,
      amountCents: quote.totalTtcCents,
      city: lead.city,
      path: `/leads/${lead.id}`,
    });
  }
  return { status: "fait", stage: latest.key };
}
