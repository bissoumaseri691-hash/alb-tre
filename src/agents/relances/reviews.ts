/**
 * Agent 3 — demandes d'avis Google après une intervention terminée (SPEC « Agent 3 ») : à J+1,
 * message avec le lien d'avis ; une seule relance à J+5. Envoyées à TOUS les clients, sans tri
 * selon la satisfaction et sans contrepartie (les deux sont interdits par Google).
 *
 * Même principe que les relances de devis : vérification horaire, une étape marquée une seule
 * fois (`avis_demande`, réf. `job:<id>:<étape>`), clé de message `avis:<intervention>:<étape>`,
 * étapes manquées sautées. Consentement « avis » exigé par lib/messaging (sinon bloqué, arrêt).
 * Sans lien d'avis dans Réglages > Société : rien ne part, l'équipe est prévenue une fois ; la
 * demande partira dès que le lien sera réglé (si l'intervention a moins de 10 jours).
 */
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { hasLeadEvent } from "@/agents/collecte/journal";
import { contacts, jobs, leads, messages } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { getAgentControl } from "@/lib/agents";
import { recordLeadEvent } from "@/lib/crm";
import { chooseChannel, sendTemplatedMessage } from "@/lib/messaging";
import { sanitizeFirstName } from "@/lib/messaging/sanitize";
import { notifyOwners } from "@/lib/notify";
import { getSetting } from "@/lib/settings";
import { RELANCES_ACTOR, RELANCES_AGENT, type FollowUpResult, type RelancesDeps } from "./types";

const DAY_MS = 86_400_000;

export const REVIEW_STAGES = [
  { key: "j1", days: 1, template: "avis_demande" },
  { key: "j5", days: 5, template: "avis_relance" },
] as const;

export const REVIEW_EVENT_TYPES = { etape: "avis_demande", arret: "avis_arretees", notification: "notification_equipe" } as const;

/** Au-delà, une intervention terminée n'appelle plus de demande d'avis. */
export const REVIEW_WINDOW_DAYS = 10;

export function reviewMessageKey(jobId: string, stage: string): string {
  return `avis:${jobId}:${stage}`;
}

async function recordOnce(db: DbOrTx, leadId: string, type: string, ref: string, data: Record<string, unknown> = {}): Promise<boolean> {
  if (await hasLeadEvent(db, leadId, type, ref)) return false;
  await recordLeadEvent(db, { leadId, type, data: { ...data, ref }, ...RELANCES_ACTOR });
  return true;
}

/** Interventions terminées depuis 1 à 10 jours, demandes d'avis ni arrêtées ni finies. */
export async function findJobsForReview(deps: { db: DbOrTx; now: () => Date }, limit = 100): Promise<string[]> {
  const now = deps.now().getTime();
  const rows = await deps.db
    .select({ id: jobs.id })
    .from(jobs)
    .where(
      and(
        eq(jobs.status, "termine"),
        gte(jobs.completedAt, new Date(now - REVIEW_WINDOW_DAYS * DAY_MS)),
        lte(jobs.completedAt, new Date(now - REVIEW_STAGES[0].days * DAY_MS)),
        sql`not exists (select 1 from lead_events s where s.lead_id = ${jobs.leadId} and s.type in (${REVIEW_EVENT_TYPES.arret}, ${REVIEW_EVENT_TYPES.etape}) and s.data->>'ref' in ('job:' || ${jobs.id}::text, 'job:' || ${jobs.id}::text || ':j5'))`,
      ),
    )
    .limit(limit);
  return rows.map((r) => r.id);
}

export async function runReviewRequest(deps: RelancesDeps, jobId: string): Promise<FollowUpResult> {
  const { db } = deps;
  const [row] = await db
    .select({ job: jobs, lead: leads, contact: contacts })
    .from(jobs)
    .innerJoin(leads, eq(leads.id, jobs.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(jobs.id, jobId))
    .limit(1);
  if (!row || row.job.status !== "termine" || !row.job.completedAt) return { status: "pas_envoye" };
  const { job, lead, contact } = row;
  const completedAt = row.job.completedAt;
  const ref = `job:${job.id}`;
  if (await hasLeadEvent(db, lead.id, REVIEW_EVENT_TYPES.arret, ref)) return { status: "arrete" };
  if (await hasLeadEvent(db, lead.id, REVIEW_EVENT_TYPES.etape, `${ref}:j5`)) return { status: "termine" };
  if (contact.oppositionAt) {
    await recordOnce(db, lead.id, REVIEW_EVENT_TYPES.arret, ref, { jobId: job.id, motif: "opposition" });
    return { status: "arrete", reason: "opposition" };
  }

  const now = deps.now();
  const control = await getAgentControl(db, RELANCES_AGENT, now);
  if (!control.canRun) return { status: "agent_arrete" };

  const elapsedDays = (now.getTime() - completedAt.getTime()) / DAY_MS;
  const due = REVIEW_STAGES.filter((s) => s.days <= elapsedDays);
  if (due.length === 0) return { status: "rien_a_faire" };
  const latest = due[due.length - 1];
  if (await hasLeadEvent(db, lead.id, REVIEW_EVENT_TYPES.etape, `${ref}:${latest.key}`)) return { status: "rien_a_faire" };

  const societe = await getSetting(db, "societe");
  const link = societe.lienAvisGoogle.trim();
  if (!link) {
    if (!(await hasLeadEvent(db, lead.id, REVIEW_EVENT_TYPES.notification, `avis_sans_lien:${job.id}`))) {
      const result = await notifyOwners(
        { db, telegram: deps.telegram, whatsapp: deps.whatsapp, appUrl: deps.appUrl, reportError: deps.reportError },
        { kind: "avis_sans_lien", firstName: contact.firstName, service: lead.service, path: "/reglages?onglet=societe" },
      );
      await recordLeadEvent(db, {
        leadId: lead.id,
        type: REVIEW_EVENT_TYPES.notification,
        data: { ref: `avis_sans_lien:${job.id}`, kind: "avis_sans_lien", envoyees: result.sent, echecs: result.failed },
        ...RELANCES_ACTOR,
      });
    }
    return { status: "differe", reason: "lien_absent" };
  }

  for (const skipped of due.slice(0, -1)) {
    await recordOnce(db, lead.id, REVIEW_EVENT_TYPES.etape, `${ref}:${skipped.key}`, { jobId: job.id, etape: skipped.key, sautee: true });
  }

  const key = reviewMessageKey(job.id, latest.key);
  const [existing] = await db.select({ channel: messages.channel }).from(messages).where(eq(messages.idempotencyKey, key)).limit(1);
  let channel: "email" | "sms";
  if (existing) {
    channel = existing.channel === "sms" ? "sms" : "email";
  } else {
    const horaires = await getSetting(db, "horaires");
    const choice = chooseChannel(contact, { preferred: "email", smsStart: horaires.smsDebut, smsEnd: horaires.smsFin, timezone: horaires.fuseau }, now);
    if (!choice) {
      await recordOnce(db, lead.id, REVIEW_EVENT_TYPES.arret, ref, { jobId: job.id, motif: "injoignable" });
      return { status: "arrete", reason: "injoignable" };
    }
    if (choice.notBefore && choice.notBefore.getTime() > now.getTime()) return { status: "differe", stage: latest.key };
    channel = choice.channel;
  }

  const outcome = await sendTemplatedMessage(deps.messaging, {
    sentBy: RELANCES_AGENT,
    agent: RELANCES_AGENT,
    leadId: lead.id,
    contactId: contact.id,
    templateKey: latest.template,
    channel,
    variables: { prenom: sanitizeFirstName(contact.firstName) ?? "", lien_avis: link },
    idempotencyKey: key,
    purpose: "avis",
  });
  if (outcome.status === "bloque") {
    await recordOnce(db, lead.id, REVIEW_EVENT_TYPES.arret, ref, { jobId: job.id, motif: outcome.detail ?? "bloque", messageId: outcome.messageId });
    return { status: "arrete", reason: outcome.detail ?? "bloque" };
  }
  if (outcome.status === "en_file") return { status: "differe", stage: latest.key };
  await recordOnce(db, lead.id, REVIEW_EVENT_TYPES.etape, `${ref}:${latest.key}`, { jobId: job.id, etape: latest.key, messageId: outcome.messageId, statut: outcome.status });
  if (outcome.status === "en_attente_validation" && !(await hasLeadEvent(db, lead.id, REVIEW_EVENT_TYPES.notification, `validation:${outcome.messageId}`))) {
    const result = await notifyOwners(
      { db, telegram: deps.telegram, whatsapp: deps.whatsapp, appUrl: deps.appUrl, reportError: deps.reportError },
      { kind: "validation_requise", firstName: contact.firstName, service: lead.service, path: "/a-valider" },
    );
    await recordLeadEvent(db, {
      leadId: lead.id,
      type: REVIEW_EVENT_TYPES.notification,
      data: { ref: `validation:${outcome.messageId}`, kind: "validation_requise", envoyees: result.sent, echecs: result.failed },
      ...RELANCES_ACTOR,
    });
  }
  return { status: "fait", stage: latest.key };
}
