/**
 * Relances de la prospection B2B par email (phase 5b-2).
 *
 * Un email de prospection parti sans réponse est relancé au plus deux fois : une relance
 * (`veille.relanceProspectionJours` après l'envoi), puis un dernier email
 * (`veille.derniereProspectionJours` après la relance). Chaque relance est un brouillon dans
 * « À valider », relu et validé comme le premier email, et part de la boîte de la société dans
 * la même conversation (même objet, en-têtes In-Reply-To et References).
 *
 * Arrêt : dès que le prospect n'est plus « Qualifié » (la personne l'a fait avancer ou l'a
 * perdu), qu'un message entrant est arrivé, qu'il s'est opposé, qu'un email précédent n'est
 * pas parti (refusé, en échec, simulé), ou qu'un brouillon attend encore. Les réponses
 * arrivent dans la boîte de la société ; quand IMAP est branché, `prospection-reponses` les
 * recopie sur la fiche (message entrant) et annule la relance en attente (`replies.ts`). Sans
 * IMAP, la file « À valider » rappelle de vérifier la boîte avant de valider.
 *
 * Préparé par le code, jamais par l'IA ; agent 5 arrêté : rien n'est préparé. Plafond du jour,
 * boîte d'envoi et clés d'idempotence (`prospection:<lead>:relance`, `…:derniere`) comme pour
 * le premier email : une vérification rejouée ne prépare jamais deux fois la même relance.
 */
import { and, eq, gte, inArray, isNull } from "drizzle-orm";
import { contacts, leads, messages, users } from "@/db/schema";
import { getAgentControl } from "@/lib/agents";
import { addDays, localDateKey } from "@/lib/agenda";
import { recordLeadEvent } from "@/lib/crm";
import { isUuid } from "@/lib/crm/utils";
import { VEILLE_SOURCES, type MessageStatus } from "@/lib/domain";
import {
  PROSPECTION_TEMPLATE_KEYS,
  seedDefaultTemplates,
  sendTemplatedMessage,
  type ProspectionFollowUpKey,
} from "@/lib/messaging";
import { getSetting } from "@/lib/settings";
import { countProspectionEmailsToday, prospectionIdempotencyKey, type ProspectionDeps } from "./prospection";

export type ProspectFollowUpDeps = ProspectionDeps & {
  reportError?: (err: unknown, context: Record<string, unknown>) => void;
};

export type ProspectFollowUpResult = {
  status: "ok" | "agent_arrete" | "coupe" | "boite_absente" | "plafond";
  relances: number;
  dernieres: number;
  /** Prospects dont la relance était due mais remise à demain (plafond du jour). */
  reportees: number;
  echecs: number;
};

/** Type d'événement écrit dans l'historique du prospect. */
export const PROSPECTION_FOLLOW_UP_EVENT_TYPE = "email_prospection_relance";

/** Au-delà de ce retard (agent arrêté longtemps), une relance n'a plus de sens : on n'écrit pas. */
export const FOLLOW_UP_GRACE_DAYS = 10;
/** Emails plus anciens ignorés (borne la lecture). */
const LOOKBACK_DAYS = 90;

const STAGES = {
  relance: { templateKey: "prospection_relance", suffix: "relance" },
  derniere: { templateKey: "prospection_derniere", suffix: "derniere" },
} as const satisfies Record<string, { templateKey: ProspectionFollowUpKey; suffix: string }>;
export type FollowUpStage = keyof typeof STAGES;

export function followUpIdempotencyKey(leadId: string, stage: FollowUpStage): string {
  return `${prospectionIdempotencyKey(leadId)}:${STAGES[stage].suffix}`;
}

/** Email de prospection d'un prospect, tel qu'il compte pour décider de la relance. */
export type ProspectionEmailRow = {
  templateKey: string | null;
  status: MessageStatus;
  subject: string | null;
  sentBy: string | null;
  sentAt: Date | null;
};

export type DueFollowUp = {
  stage: FollowUpStage;
  /** Email auquel la relance fait suite (date d'envoi, ordre de traitement). */
  previousSentAt: Date;
  /** Premier email : objet repris, personne qui l'a préparé (signature). */
  first: ProspectionEmailRow;
};

const PENDING: readonly MessageStatus[] = ["en_attente_validation", "en_file"];

/**
 * Étape due aujourd'hui pour un prospect, ou null. Le délai se compte en jours de calendrier
 * dans le fuseau de la société (envoi lundi, relance à 4 jours : vendredi).
 */
export function dueFollowUp(
  rows: readonly ProspectionEmailRow[],
  p: { relanceDays: number; derniereDays: number; today: string; timeZone: string },
): DueFollowUp | null {
  if (rows.some((r) => PENDING.includes(r.status))) return null;
  const first = rows.find((r) => r.templateKey === "prospection_syndic" || r.templateKey === "prospection_entreprise");
  const relance = rows.find((r) => r.templateKey === STAGES.relance.templateKey);
  const derniere = rows.find((r) => r.templateKey === STAGES.derniere.templateKey);
  if (!first || first.status !== "envoye" || !first.sentAt || derniere) return null;

  let stage: FollowUpStage;
  let previous: Date;
  let days: number;
  if (relance) {
    if (relance.status !== "envoye" || !relance.sentAt) return null;
    stage = "derniere";
    previous = relance.sentAt;
    days = p.derniereDays;
  } else {
    stage = "relance";
    previous = first.sentAt;
    days = p.relanceDays;
  }
  if (days <= 0) return null;
  const sentDay = localDateKey(previous, p.timeZone);
  if (p.today < addDays(sentDay, days) || p.today > addDays(sentDay, days + FOLLOW_UP_GRACE_DAYS)) return null;
  return { stage, previousSentAt: previous, first };
}

/** De quoi parle l'email, tiré de la source du prospect (« Je reviens vers vous pour … »). */
export function followUpTopic(source: string): string {
  return source === "veille_rnic" ? "les vitres des parties communes de vos immeubles" : "les vitres de vos locaux";
}

function oneLine(value: string | null | undefined, max: number): string | null {
  if (!value) return null;
  const text = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

/**
 * Vérification quotidienne (jours ouvrés) : prépare les relances dues dans « À valider », les
 * plus anciennes d'abord, dans la limite du plafond du jour.
 */
export async function prepareDueProspectFollowUps(deps: ProspectFollowUpDeps): Promise<ProspectFollowUpResult> {
  const db = deps.messaging.db;
  const now = deps.messaging.now();
  const result: ProspectFollowUpResult = { status: "ok", relances: 0, dernieres: 0, reportees: 0, echecs: 0 };

  const control = await getAgentControl(db, "veille", now);
  if (!control.enabled) return { ...result, status: "agent_arrete" };
  const [veille, agents, horaires, company] = await Promise.all([
    getSetting(db, "veille"),
    getSetting(db, "agents"),
    getSetting(db, "horaires"),
    getSetting(db, "societe"),
  ]);
  const perDay = veille.emailsProspectionParJour;
  if (perDay === 0 || veille.relanceProspectionJours === 0) return { ...result, status: "coupe" };
  if (!deps.mailboxReady && !agents.simulationGlobale) return { ...result, status: "boite_absente" };

  // Emails de prospection des prospects encore « Qualifiés », sans opposition.
  const rows = await db
    .select({
      leadId: leads.id,
      source: leads.source,
      contactId: contacts.id,
      companyName: contacts.companyName,
      templateKey: messages.templateKey,
      status: messages.status,
      subject: messages.subject,
      sentBy: messages.sentBy,
      sentAt: messages.sentAt,
    })
    .from(messages)
    .innerJoin(leads, eq(leads.id, messages.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(
      and(
        inArray(messages.templateKey, [...PROSPECTION_TEMPLATE_KEYS]),
        eq(messages.direction, "sortant"),
        gte(messages.createdAt, new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000)),
        eq(leads.status, "qualifie"),
        inArray(leads.source, [...VEILLE_SOURCES]),
        eq(contacts.type, "pro"),
        isNull(contacts.oppositionAt),
      ),
    );
  if (rows.length === 0) return result;

  const leadIds = [...new Set(rows.map((r) => r.leadId))];
  const answered = new Set(
    (
      await db
        .select({ leadId: messages.leadId })
        .from(messages)
        .where(and(inArray(messages.leadId, leadIds), eq(messages.direction, "entrant")))
    ).map((r) => r.leadId),
  );

  const today = localDateKey(now, horaires.fuseau);
  const due: Array<DueFollowUp & { leadId: string; source: string; contactId: string; companyName: string | null }> = [];
  for (const leadId of leadIds) {
    if (answered.has(leadId)) continue;
    const own = rows.filter((r) => r.leadId === leadId);
    const next = dueFollowUp(own, {
      relanceDays: veille.relanceProspectionJours,
      derniereDays: veille.derniereProspectionJours,
      today,
      timeZone: horaires.fuseau,
    });
    if (next) due.push({ ...next, leadId, source: own[0].source, contactId: own[0].contactId, companyName: own[0].companyName });
  }
  if (due.length === 0) return result;
  due.sort((a, b) => a.previousSentAt.getTime() - b.previousSentAt.getTime());

  const remaining = perDay - (await countProspectionEmailsToday(db, now, horaires.fuseau));
  if (remaining <= 0) return { ...result, status: "plafond", reportees: due.length };
  result.reportees = Math.max(0, due.length - remaining);

  await seedDefaultTemplates(db, PROSPECTION_TEMPLATE_KEYS);
  const signatures = new Map<string, string | null>();
  for (const item of due.slice(0, remaining)) {
    try {
      const sentBy = item.first.sentBy;
      if (!sentBy) throw new Error("Premier email sans auteur.");
      if (!signatures.has(sentBy)) {
        const [u] = isUuid(sentBy) ? await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, sentBy)).limit(1) : [];
        signatures.set(sentBy, oneLine(u?.fullName, 80));
      }
      const outcome = await sendTemplatedMessage(deps.messaging, {
        // Même personne que le premier email : c'est elle qui signe, et sa validation qui compte.
        sentBy,
        agent: null,
        leadId: item.leadId,
        contactId: item.contactId,
        templateKey: STAGES[item.stage].templateKey,
        channel: "email",
        variables: {
          nom_entreprise: oneLine(item.companyName, 80) ?? "",
          sujet: followUpTopic(item.source),
          objet: oneLine(item.first.subject, 120) ?? "",
          signature: signatures.get(sentBy) ?? `L'équipe ${company.nom}`,
          lien_site: deps.appUrl.replace(/\/+$/, ""),
        },
        idempotencyKey: followUpIdempotencyKey(item.leadId, item.stage),
        purpose: "prospection",
      });
      if (outcome.status !== "en_attente_validation" || !outcome.approvalId) {
        result.echecs += 1;
        continue;
      }
      await recordLeadEvent(db, {
        leadId: item.leadId,
        type: PROSPECTION_FOLLOW_UP_EVENT_TYPE,
        // Identifiants seulement : ni l'adresse ni le texte de l'email.
        data: { messageId: outcome.messageId, approvalId: outcome.approvalId, etape: item.stage },
        actorType: "agent",
        actorId: "veille",
      });
      if (item.stage === "relance") result.relances += 1;
      else result.dernieres += 1;
    } catch (err) {
      result.echecs += 1;
      deps.reportError?.(err, { source: "prospection-relances", leadId: item.leadId, etape: item.stage });
    }
  }
  return result;
}
