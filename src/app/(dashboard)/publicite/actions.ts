"use server";

import { revalidatePath } from "next/cache";
import { activateCreatedAd } from "@/agents/pub/apply";
import { getDb } from "@/db";
import { isUuid } from "@/lib/approvals/decide";
import { runAction } from "@/lib/dashboard/actions";
import { actionError, actionOk, requirePermission, type ActionResult, type ActionState } from "@/lib/dashboard/context";
import { isMetaAdsConfigured } from "@/lib/meta/ads";
import { createMetaAdsWriter } from "@/lib/meta/ads-write";

/**
 * Activer d'un clic une pub créée EN PAUSE par l'application (phase 4d). Propriétaire
 * uniquement ; le budget quotidien est revérifié chez Meta contre le plafond des réglages.
 */
export async function activateAdAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("ads:decide");
  return runAction("publicite.activer", async () => {
    const approvalId = String(form.get("approvalId") ?? "");
    const adId = String(form.get("adId") ?? "");
    if (!isUuid(approvalId) || !/^\d{1,25}$/.test(adId)) return actionError("Pub inconnue.");
    const result = await activateCreatedAd(
      { db: getDb(), writer: createMetaAdsWriter(), writerConfigured: isMetaAdsConfigured(), now: () => new Date() },
      { approvalId, adId, userId: user.id },
    );
    revalidatePath("/publicite");
    return result.ok ? actionOk(result.message) : actionError(result.message);
  });
}
