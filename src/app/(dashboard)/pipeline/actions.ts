"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { runAction } from "@/lib/dashboard/actions";
import { requireLeadAccess, type ActionResult } from "@/lib/dashboard/context";
import { leadIdOf, moveLead } from "@/lib/dashboard/lead-actions";

/** Déplacement d'une carte (glisser-déposer ou menu de la carte). */
export async function moveLeadAction(input: unknown): Promise<ActionResult> {
  const { user, lead } = await requireLeadAccess(leadIdOf(input));
  return runAction("pipeline.deplacer", async () => {
    const result = await moveLead(getDb(), user, input);
    if (result.ok) {
      revalidatePath("/pipeline");
      revalidatePath(`/leads/${lead.id}`);
    }
    return result;
  });
}
