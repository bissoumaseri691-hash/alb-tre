/**
 * Interventions (`jobs`, SPEC « Tableau de bord » 4 et phase 3) : planning, check-list, photos
 * avant / après, accord du client pour réutiliser les photos, durée réelle, statut.
 *
 * Accès : le propriétaire voit tout ; un employé voit les interventions dont il fait partie de
 * l'équipe, ou celles des demandes qui lui sont assignées. Le droit `jobs:manage` est vérifié par
 * l'action appelante ; l'accès à l'intervention précise est vérifié ici (`canAccessJob`).
 * « Terminer » exige au moins une photo « après » (SPEC : « mission marquée terminée (photos
 * jointes) ») : c'est ce qui déclenchera la demande d'avis (3c).
 */
import { and, asc, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { contacts, jobs, leads, quotes, users, type Job } from "@/db/schema";
import type { Db, DbOrTx } from "@/db/types";
import { can } from "@/lib/auth/roles";
import type { CurrentUser } from "@/lib/auth/types";
import { recordCommissionForJob } from "@/lib/commissions";
import { recordLeadEvent } from "@/lib/crm";
import { isUuid } from "@/lib/crm/utils";
import { getSetting } from "@/lib/settings";
import { isSafePhotoPath } from "@/lib/storage/photos";

export class JobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JobError";
  }
}

export const JOB_EVENT_TYPES = {
  planifiee: "intervention_planifiee",
  terminee: "intervention_terminee",
  annulee: "intervention_annulee",
} as const;

/** Photos par intervention et par moment (avant / après). */
export const JOB_PHOTOS_MAX = 12;

export type ChecklistItem = { label: string; fait: boolean };
const ChecklistSchema = z.array(z.object({ label: z.string(), fait: z.boolean() }));

export function readChecklist(job: Pick<Job, "checklist">): ChecklistItem[] {
  const parsed = ChecklistSchema.safeParse(job.checklist);
  return parsed.success ? parsed.data : [];
}

type Actor = Pick<CurrentUser, "id" | "role">;

/** Le propriétaire voit tout ; un employé, ses interventions (équipe) ou celles de ses demandes. */
export function canAccessJob(user: Actor, job: Pick<Job, "team">, lead: { assignedTo: string | null }): boolean {
  if (can(user, "leads:view_all")) return true;
  return job.team.includes(user.id) || (lead.assignedTo !== null && lead.assignedTo === user.id);
}

async function lockJob(tx: DbOrTx, jobId: string): Promise<Job> {
  if (!isUuid(jobId)) throw new JobError("Intervention introuvable.");
  const [job] = await tx.select().from(jobs).where(eq(jobs.id, jobId)).limit(1).for("update");
  if (!job) throw new JobError("Intervention introuvable.");
  return job;
}

function assertOpen(job: Job): void {
  if (job.status === "termine") throw new JobError("Cette intervention est terminée.");
  if (job.status === "annule") throw new JobError("Cette intervention est annulée.");
}

export async function createJob(
  db: Db,
  p: { leadId: string; scheduledAt: Date; teamUserIds: string[]; userId: string; now?: Date },
): Promise<Job> {
  if (!isUuid(p.leadId)) throw new JobError("Demande introuvable.");
  if (Number.isNaN(p.scheduledAt.getTime())) throw new JobError("Date de l'intervention invalide.");
  const team = [...new Set(p.teamUserIds)].filter(isUuid);
  if (team.length === 0) throw new JobError("Choisissez au moins une personne pour l'intervention.");
  const now = p.now ?? new Date();
  return db.transaction(async (tx) => {
    const [lead] = await tx.select({ id: leads.id, status: leads.status }).from(leads).where(eq(leads.id, p.leadId)).limit(1);
    if (!lead) throw new JobError("Demande introuvable.");
    if (lead.status === "rejete" || lead.status === "perdu") throw new JobError("Cette demande est close : rouvrez-la avant de planifier une intervention.");
    const people = await tx.select({ id: users.id }).from(users).where(and(inArray(users.id, team), eq(users.active, true)));
    if (people.length !== team.length) throw new JobError("Une personne choisie n'existe pas ou n'est plus active.");
    // Devis de référence : le dernier devis validé ou envoyé de la demande, s'il y en a un.
    const [quote] = await tx
      .select({ id: quotes.id })
      .from(quotes)
      .where(and(eq(quotes.leadId, lead.id), inArray(quotes.status, ["valide", "envoye", "accepte"])))
      .orderBy(desc(quotes.version))
      .limit(1);
    const { checklist } = await getSetting(tx, "interventions");
    const [job] = await tx
      .insert(jobs)
      .values({
        leadId: lead.id,
        quoteId: quote?.id ?? null,
        scheduledAt: p.scheduledAt,
        team,
        checklist: checklist.map((label) => ({ label, fait: false })),
        status: "planifie",
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    await recordLeadEvent(tx, {
      leadId: lead.id,
      type: JOB_EVENT_TYPES.planifiee,
      data: { jobId: job.id, date: p.scheduledAt.toISOString(), equipe: team.length },
      actorType: "humain",
      actorId: p.userId,
    });
    return job;
  });
}

/** Coche ou décoche les éléments de la check-list (indices cochés). */
export async function updateJobChecklist(db: Db, p: { jobId: string; doneIndexes: number[]; now?: Date }): Promise<void> {
  await db.transaction(async (tx) => {
    const job = await lockJob(tx, p.jobId);
    assertOpen(job);
    const done = new Set(p.doneIndexes);
    const checklist = readChecklist(job).map((item, i) => ({ ...item, fait: done.has(i) }));
    const status = job.status === "planifie" && checklist.some((c) => c.fait) ? "en_cours" : job.status;
    await tx.update(jobs).set({ checklist, status, updatedAt: p.now ?? new Date() }).where(eq(jobs.id, job.id));
  });
}

/** Ajoute des photos déjà déposées dans le stockage (chemins), avant ou après. */
export async function addJobPhotos(db: Db, p: { jobId: string; moment: "avant" | "apres"; paths: string[]; now?: Date }): Promise<void> {
  if (p.paths.length === 0) return;
  if (!p.paths.every(isSafePhotoPath)) throw new JobError("Chemin de photo invalide.");
  await db.transaction(async (tx) => {
    const job = await lockJob(tx, p.jobId);
    if (job.status === "annule") throw new JobError("Cette intervention est annulée.");
    const current = p.moment === "avant" ? job.photosBefore : job.photosAfter;
    const next = [...current, ...p.paths];
    if (next.length > JOB_PHOTOS_MAX) throw new JobError(`${JOB_PHOTOS_MAX} photos « ${p.moment} » au plus.`);
    await tx
      .update(jobs)
      .set({ ...(p.moment === "avant" ? { photosBefore: next } : { photosAfter: next }), updatedAt: p.now ?? new Date() })
      .where(eq(jobs.id, job.id));
  });
}

/** Accord du client pour réutiliser les photos (publicité) et durée réelle. */
export async function updateJobDetails(
  db: Db,
  p: { jobId: string; photoReuseConsent: boolean; actualMinutes: number | null; now?: Date },
): Promise<void> {
  if (p.actualMinutes !== null && (!Number.isInteger(p.actualMinutes) || p.actualMinutes < 0 || p.actualMinutes > 24 * 60)) {
    throw new JobError("Durée réelle invalide (en minutes, 24 h au plus).");
  }
  const now = p.now ?? new Date();
  await db.transaction(async (tx) => {
    const job = await lockJob(tx, p.jobId);
    if (job.status === "annule") throw new JobError("Cette intervention est annulée.");
    await tx
      .update(jobs)
      .set({
        photoReuseConsent: p.photoReuseConsent,
        // Date de l'accord gardée tant qu'il n'est pas retiré.
        photoReuseConsentAt: p.photoReuseConsent ? (job.photoReuseConsentAt ?? now) : null,
        actualMinutes: p.actualMinutes,
        updatedAt: now,
      })
      .where(eq(jobs.id, job.id));
  });
}

/** Terminer : au moins une photo « après » ; date de fin enregistrée (déclenche la demande d'avis, 3c). */
export async function completeJob(db: Db, p: { jobId: string; userId: string; now?: Date }): Promise<void> {
  const now = p.now ?? new Date();
  await db.transaction(async (tx) => {
    const job = await lockJob(tx, p.jobId);
    assertOpen(job);
    if (job.photosAfter.length === 0) throw new JobError("Ajoutez au moins une photo « après » avant de terminer l'intervention.");
    await tx.update(jobs).set({ status: "termine", completedAt: now, updatedAt: now }).where(eq(jobs.id, job.id));
    await recordLeadEvent(tx, {
      leadId: job.leadId,
      type: JOB_EVENT_TYPES.terminee,
      data: { jobId: job.id, photos: job.photosBefore.length + job.photosAfter.length, dureeReelle: job.actualMinutes },
      actorType: "humain",
      actorId: p.userId,
    });
    // Rémunération de l'assistante qui suit la demande (première prestation seulement).
    await recordCommissionForJob(tx, job, now);
  });
}

export async function cancelJob(db: Db, p: { jobId: string; userId: string; reason: string; now?: Date }): Promise<void> {
  const reason = p.reason.trim();
  if (reason.length < 3) throw new JobError("Indiquez pourquoi l'intervention est annulée.");
  const now = p.now ?? new Date();
  await db.transaction(async (tx) => {
    const job = await lockJob(tx, p.jobId);
    assertOpen(job);
    await tx.update(jobs).set({ status: "annule", updatedAt: now }).where(eq(jobs.id, job.id));
    await recordLeadEvent(tx, { leadId: job.leadId, type: JOB_EVENT_TYPES.annulee, data: { jobId: job.id, motif: reason.slice(0, 500) }, actorType: "humain", actorId: p.userId });
  });
}

export type JobListItem = {
  id: string;
  scheduledAt: Date | null;
  status: Job["status"];
  leadId: string;
  firstName: string | null;
  service: string | null;
  city: string | null;
  photos: number;
};

/** Interventions visibles par la personne : à venir et des 30 derniers jours (puis les plus anciennes, au plus 200). */
export async function listJobsForUser(db: DbOrTx, user: Actor, now: Date = new Date()): Promise<JobListItem[]> {
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const visibility = can(user, "leads:view_all")
    ? undefined
    : or(sql`${jobs.team} @> ${JSON.stringify([user.id])}::jsonb`, eq(leads.assignedTo, user.id));
  const rows = await db
    .select({ job: jobs, firstName: contacts.firstName, service: leads.service, city: leads.city })
    .from(jobs)
    .innerJoin(leads, eq(leads.id, jobs.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(and(visibility, or(gte(jobs.scheduledAt, since), inArray(jobs.status, ["planifie", "en_cours"]))))
    .orderBy(asc(jobs.scheduledAt))
    .limit(200);
  return rows.map((r) => ({
    id: r.job.id,
    scheduledAt: r.job.scheduledAt,
    status: r.job.status,
    leadId: r.job.leadId,
    firstName: r.firstName,
    service: r.service,
    city: r.city,
    photos: r.job.photosBefore.length + r.job.photosAfter.length,
  }));
}

/** Intervention et ce qu'il faut pour s'y rendre (adresse, téléphone), si la personne y a accès. */
export async function getJobForUser(db: DbOrTx, user: Actor, jobId: string) {
  if (!isUuid(jobId)) return null;
  const [row] = await db
    .select({ job: jobs, lead: leads, contact: contacts })
    .from(jobs)
    .innerJoin(leads, eq(leads.id, jobs.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(jobs.id, jobId))
    .limit(1);
  if (!row || !canAccessJob(user, row.job, row.lead)) return null;
  const team = row.job.team.length
    ? await db.select({ id: users.id, fullName: users.fullName, email: users.email }).from(users).where(inArray(users.id, row.job.team))
    : [];
  return { ...row, team: team.map((u) => ({ id: u.id, name: u.fullName?.trim() || u.email })) };
}

/** Interventions d'une demande (fiche), de la plus récente à la plus ancienne. */
export async function listLeadJobs(db: DbOrTx, leadId: string): Promise<Job[]> {
  if (!isUuid(leadId)) return [];
  return db.select().from(jobs).where(eq(jobs.leadId, leadId)).orderBy(desc(jobs.scheduledAt));
}
