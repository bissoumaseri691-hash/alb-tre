"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { canEditLead, type CurrentUser } from "@/lib/auth";
import { runAction } from "@/lib/dashboard/actions";
import { actionError, actionOk, findAccessibleLead, requirePermission, type ActionResult, type ActionState } from "@/lib/dashboard/context";
import { JobError, addJobPhotos, cancelJob, completeJob, createJob, getJobForUser, updateJobChecklist, updateJobDetails } from "@/lib/jobs";
import { zonedWallTimeToInstant } from "@/lib/messaging/channel";
import { getSetting } from "@/lib/settings";
import { PhotoValidationError, isPhotoStorageConfigured, uploadLeadPhotos } from "@/lib/storage";

/**
 * Interventions : chaque action exige `jobs:manage` (propriétaire et employé) PUIS l'accès à
 * l'intervention précise (équipe, demande assignée, ou propriétaire).
 */

function known(err: unknown): ActionResult | null {
  if (err instanceof JobError) return actionError(err.message);
  if (err instanceof PhotoValidationError) return actionError(err.message);
  return null;
}

/** Intervention visée par le formulaire, si la personne (déjà vérifiée) y a accès. */
function accessibleJob(user: CurrentUser, form: FormData) {
  return getJobForUser(getDb(), user, String(form.get("jobId") ?? ""));
}

function refresh(jobId: string, leadId: string): void {
  revalidatePath(`/interventions/${jobId}`);
  revalidatePath("/interventions");
  revalidatePath(`/leads/${leadId}`);
}

const DateTimeLocal = z.string().regex(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/, "Date et heure de l'intervention attendues.");

/** Planifier une intervention depuis la fiche d'une demande. */
export async function planJobAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("jobs:manage");
  return runAction("interventions.planifier", async () => {
    const db = getDb();
    const lead = await findAccessibleLead(db, user, form.get("leadId"));
    if (!lead || !canEditLead(user, lead)) return actionError("Demande introuvable.");
    const when = DateTimeLocal.safeParse(String(form.get("date") ?? ""));
    if (!when.success) return actionError("Date et heure de l'intervention attendues.", { date: "Date et heure attendues." });
    const [, y, mo, d, h, mi] = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(when.data)!.map(Number);
    const { fuseau } = await getSetting(db, "horaires");
    const scheduledAt = zonedWallTimeToInstant({ year: y, month: mo, day: d, hour: h, minute: mi }, fuseau);
    const team = form.getAll("equipe").map(String);
    try {
      const job = await createJob(db, { leadId: lead.id, scheduledAt, teamUserIds: team.length > 0 ? team : [user.id], userId: user.id });
      refresh(job.id, lead.id);
      return actionOk("Intervention planifiée.");
    } catch (err) {
      return known(err) ?? Promise.reject(err);
    }
  });
}

export async function checklistAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("jobs:manage");
  const job = await accessibleJob(user, form);
  return runAction("interventions.checklist", async () => {
    if (!job) return actionError("Intervention introuvable.");
    const done = form.getAll("fait").map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < 50);
    try {
      await updateJobChecklist(getDb(), { jobId: job.job.id, doneIndexes: done });
      refresh(job.job.id, job.lead.id);
      return actionOk("Check-list enregistrée.");
    } catch (err) {
      return known(err) ?? Promise.reject(err);
    }
  });
}

export async function uploadJobPhotosAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("jobs:manage");
  const job = await accessibleJob(user, form);
  return runAction("interventions.photos", async () => {
    if (!job) return actionError("Intervention introuvable.");
    const moment = form.get("moment") === "apres" ? "apres" : "avant";
    const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
    if (files.length === 0) return actionError("Choisissez au moins une photo.");
    if (!isPhotoStorageConfigured()) return actionError("Le stockage des photos n'est pas configuré : impossible de les enregistrer.");
    try {
      const paths = await uploadLeadPhotos(files, `interventions/${job.job.id}/${moment}`);
      await addJobPhotos(getDb(), { jobId: job.job.id, moment, paths });
      refresh(job.job.id, job.lead.id);
      return actionOk(paths.length > 1 ? `${paths.length} photos ajoutées.` : "Photo ajoutée.");
    } catch (err) {
      return known(err) ?? Promise.reject(err);
    }
  });
}

export async function jobDetailsAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("jobs:manage");
  const job = await accessibleJob(user, form);
  return runAction("interventions.details", async () => {
    if (!job) return actionError("Intervention introuvable.");
    const minutesText = String(form.get("dureeReelle") ?? "").trim();
    const minutes = minutesText === "" ? null : Number(minutesText);
    if (minutes !== null && !Number.isInteger(minutes)) return actionError("Durée réelle : un nombre de minutes.", { dureeReelle: "Nombre de minutes attendu." });
    try {
      await updateJobDetails(getDb(), { jobId: job.job.id, photoReuseConsent: form.get("accordPhotos") === "on", actualMinutes: minutes });
      refresh(job.job.id, job.lead.id);
      return actionOk("Enregistré.");
    } catch (err) {
      return known(err) ?? Promise.reject(err);
    }
  });
}

export async function completeJobAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("jobs:manage");
  const job = await accessibleJob(user, form);
  return runAction("interventions.terminer", async () => {
    if (!job) return actionError("Intervention introuvable.");
    try {
      await completeJob(getDb(), { jobId: job.job.id, userId: user.id });
      refresh(job.job.id, job.lead.id);
      return actionOk("Intervention terminée. Merci !");
    } catch (err) {
      return known(err) ?? Promise.reject(err);
    }
  });
}

export async function cancelJobAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("jobs:manage");
  const job = await accessibleJob(user, form);
  return runAction("interventions.annuler", async () => {
    if (!job) return actionError("Intervention introuvable.");
    try {
      await cancelJob(getDb(), { jobId: job.job.id, userId: user.id, reason: String(form.get("motif") ?? "") });
      refresh(job.job.id, job.lead.id);
      return actionOk("Intervention annulée.");
    } catch (err) {
      return known(err) ?? Promise.reject(err);
    }
  });
}
