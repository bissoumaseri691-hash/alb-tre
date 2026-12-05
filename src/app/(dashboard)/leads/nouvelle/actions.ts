"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { runAction } from "@/lib/dashboard/actions";
import { actionOk, requirePermission, type ActionResult, type ActionState } from "@/lib/dashboard/context";
import { createManualLead, newLeadCreatedHref } from "@/lib/dashboard/new-lead";
import { createGeoplateformeGeocoder } from "@/lib/geo";
import { captureError } from "@/lib/observability";

/**
 * Saisie manuelle d'une demande. Barrière d'accès d'abord ; la logique revérifie le droit,
 * valide le formulaire, écrit en base puis localise l'adresse. Succès : redirection vers la fiche.
 */
export async function createLeadAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("leads:create");
  let target: string | null = null;
  const result = await runAction("leads.nouvelle", async () => {
    const created = await createManualLead(
      {
        db: getDb(),
        geocoder: createGeoplateformeGeocoder(),
        now: () => new Date(),
        reportError: (error, context) => captureError(error, context),
      },
      user,
      form,
    );
    if (!created.ok) return created;
    target = newLeadCreatedHref(created);
    return actionOk();
  });
  if (target) {
    revalidatePath("/pipeline");
    redirect(target);
  }
  return result;
}
