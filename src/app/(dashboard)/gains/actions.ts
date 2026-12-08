"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { markCommissionsPaid } from "@/lib/commissions";
import { runAction } from "@/lib/dashboard/actions";
import { actionError, actionOk, requirePermission, type ActionResult, type ActionState } from "@/lib/dashboard/context";
import { formatEuros } from "@/lib/dashboard/format";

/** Note comme payées les sommes dues à une personne. Réservé au propriétaire (`settings:edit`). */
export async function markPaidAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("gains.payer", async () => {
    const userId = z.guid().safeParse(form.get("userId"));
    if (!userId.success) return actionError("Personne inconnue.");
    const result = await markCommissionsPaid(getDb(), user, userId.data);
    revalidatePath("/gains");
    return result.count === 0 ? actionOk("Rien à noter : aucune somme due.") : actionOk(`${formatEuros(result.totalCents)} notés comme payés.`);
  });
}
