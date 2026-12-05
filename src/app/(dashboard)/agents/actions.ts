"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { runAction } from "@/lib/dashboard/actions";
import { setAgentSwitch, setGlobalSimulation } from "@/lib/dashboard/agents";
import { requirePermission, type ActionResult, type ActionState } from "@/lib/dashboard/context";

/**
 * Interrupteurs de l'écran « Agents ». Propriétaire uniquement (`agents:toggle`) ; la logique
 * revérifie le droit. Le bandeau « Mode simulation » de la coquille est rafraîchi aussi.
 */

function refresh() {
  revalidatePath("/agents");
  revalidatePath("/", "layout");
}

export async function setGlobalSimulationAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("agents:toggle");
  return runAction("agents.simulation-globale", async () => {
    const result = await setGlobalSimulation(getDb(), user, form);
    if (result.ok) refresh();
    return result;
  });
}

export async function setAgentSwitchAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("agents:toggle");
  return runAction("agents.interrupteur", async () => {
    const result = await setAgentSwitch(getDb(), user, form);
    if (result.ok) refresh();
    return result;
  });
}
