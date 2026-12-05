"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { approvalDecided, inngest } from "@/inngest/client";
import { createRuntimeDeps } from "@/inngest/deps";
import { processApprovalDecision } from "@/lib/approvals";
import { runAction } from "@/lib/dashboard/actions";
import { decideAndDispatch } from "@/lib/dashboard/approvals";
import { requirePermission, type ActionResult, type ActionState } from "@/lib/dashboard/context";
import { captureError } from "@/lib/observability";

/**
 * Suite d'une décision : événement Inngest (rejouable, identifiant déterministe). Si Inngest ne
 * répond pas, la décision est traitée tout de suite ici : `processApprovalDecision` est
 * idempotent, un double traitement ne renvoie jamais le message.
 */
async function dispatchApproval(approvalId: string): Promise<void> {
  try {
    await inngest.send(approvalDecided.create({ approvalId }, { id: `validation-${approvalId}` }));
  } catch (err) {
    captureError(err, { source: "a-valider", etape: "inngest" });
    const deps = createRuntimeDeps();
    await processApprovalDecision({ db: deps.db, messaging: deps.messaging }, approvalId);
  }
}

/** Valider, modifier ou refuser un élément de la file. Propriétaire uniquement. */
export async function decideApprovalAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("approvals:decide");
  return runAction("a-valider.decision", async () => {
    const result = await decideAndDispatch({ db: getDb(), dispatch: dispatchApproval }, user, form);
    revalidatePath("/a-valider");
    revalidatePath("/", "layout");
    return result;
  });
}
