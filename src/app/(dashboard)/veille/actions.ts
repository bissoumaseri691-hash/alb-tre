"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { runAction } from "@/lib/dashboard/actions";
import { actionError, actionOk, requirePermission, type ActionResult, type ActionState } from "@/lib/dashboard/context";
import { ProspectError, callProspect, dismissProspect } from "@/lib/dashboard/veille";

/** Décisions sur un prospect de la veille (propriétaire : `leads:view_all`). */
export async function callProspectAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("leads:view_all");
  return runAction("veille.appeler", async () => {
    try {
      await callProspect(getDb(), { leadId: String(form.get("leadId") ?? ""), userId: user.id });
    } catch (err) {
      if (err instanceof ProspectError) return actionError(err.message);
      throw err;
    }
    revalidatePath("/veille");
    revalidatePath("/pipeline");
    return actionOk("Ajouté au pipeline (« Qualifié »), à votre nom.");
  });
}

export async function dismissProspectAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("leads:view_all");
  return runAction("veille.ecarter", async () => {
    try {
      await dismissProspect(getDb(), { leadId: String(form.get("leadId") ?? ""), userId: user.id, reason: String(form.get("motif") ?? "") });
    } catch (err) {
      if (err instanceof ProspectError) return actionError(err.message);
      throw err;
    }
    revalidatePath("/veille");
    return actionOk("Prospect écarté.");
  });
}
