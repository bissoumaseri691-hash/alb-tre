"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { inngest, leadReceived } from "@/inngest/client";
import { runAction } from "@/lib/dashboard/actions";
import {
  actionError,
  actionOk,
  findAccessibleLead,
  requireLeadAccess,
  requirePermission,
  type ActionResult,
  type ActionState,
} from "@/lib/dashboard/context";
import { addNote, assignLead, moveLead, relaunchProcessing, updateFiche } from "@/lib/dashboard/lead-actions";
import { captureError } from "@/lib/observability";
import { eraseContact } from "@/lib/rgpd";
import { isPhotoStorageConfigured, removeLeadPhotos } from "@/lib/storage";

/**
 * Actions de la fiche lead. Chacune commence par `requireLeadAccess` (utilisateur actif ET
 * demande accessible, sinon 404) ; la logique revérifie les droits fins (modifier, assigner).
 */

function refresh(leadId: string) {
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/pipeline");
}

export async function changeStatusAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const { user, lead } = await requireLeadAccess(form.get("leadId"));
  return runAction("fiche.statut", async () => {
    const result = await moveLead(getDb(), user, form);
    if (result.ok) refresh(lead.id);
    return result;
  });
}

export async function updateFicheAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const { user, lead } = await requireLeadAccess(form.get("leadId"));
  return runAction("fiche.chiffrage", async () => {
    const result = await updateFiche(getDb(), user, lead.id, form);
    if (result.ok) refresh(lead.id);
    return result;
  });
}

export async function addNoteAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const { user, lead } = await requireLeadAccess(form.get("leadId"));
  return runAction("fiche.note", async () => {
    const result = await addNote(getDb(), user, lead.id, form.get("note"));
    if (result.ok) refresh(lead.id);
    return result;
  });
}

export async function assignAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const { user, lead } = await requireLeadAccess(form.get("leadId"));
  return runAction("fiche.assignation", async () => {
    const result = await assignLead(getDb(), user, lead.id, form.get("assignee"));
    if (result.ok) refresh(lead.id);
    return result;
  });
}

export async function relaunchAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const { user, lead } = await requireLeadAccess(form.get("leadId"));
  return runAction("fiche.relance", async () => {
    const result = await relaunchProcessing(getDb(), user, lead.id, {
      now: () => new Date(),
      emit: async (leadId, eventId) => {
        await inngest.send(leadReceived.create({ leadId }, { id: eventId }));
      },
    });
    if (result.ok) refresh(lead.id);
    return result;
  });
}

/**
 * Suppression RGPD du contact de cette demande (et de toutes ses demandes). Propriétaire
 * uniquement ; la logique revérifie le droit et exige la confirmation « SUPPRIMER ».
 * Succès : retour au pipeline (la fiche n'existe plus), avec un bandeau de confirmation.
 */
export async function deleteContactAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("contacts:rgpd");
  const lead = await findAccessibleLead(getDb(), user, form.get("leadId"));
  if (!lead) return actionError("Cette demande n'existe plus.");
  const result = await runAction("fiche.rgpd.suppression", async () => {
    const erased = await eraseContact(
      { db: getDb(), storage: { configured: isPhotoStorageConfigured(), remove: removeLeadPhotos }, report: captureError },
      user,
      { contactId: lead.contactId, confirm: form.get("confirm") },
    );
    // Un seul champ : le message général suffit (pas de doublon dans la liste des erreurs par champ).
    if (!erased.ok) return actionError(erased.error);
    return actionOk(erased.warning ?? undefined);
  });
  if (!result.ok) return result;
  revalidatePath("/pipeline");
  redirect(result.message ? "/pipeline?suppression=partielle" : "/pipeline?suppression=ok");
}
