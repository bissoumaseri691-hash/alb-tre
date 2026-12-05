import { NonRetriableError } from "inngest";
import { z } from "zod";
import { captureError } from "@/lib/observability";
import { createWhatsAppClient } from "@/lib/notify/whatsapp";
import {
  planCallbackAlert,
  sendCallbackAlert,
  type CallbackDeps,
  type CallbackPlan,
  type CallbackSendResult,
} from "@/lib/notify/callback";
import { inngest, leadReceived } from "./client";
import { createRuntimeDeps } from "./deps";
import { toStepTools, type StepTools } from "./steps";

/**
 * Alerte de rappel (src/lib/notify/callback.ts) : à chaque demande reçue du site ou de Meta,
 * alerte immédiate des propriétaires, puis relances à +5 et +15 minutes (réglage) tant que
 * personne n'a rappelé. Les attentes sont durables (Inngest) : un redéploiement ne les perd pas.
 * Les sorties d'étape ne contiennent que des statuts et des compteurs.
 */

export const CALLBACK_FUNCTION_ID = "notifications-alerte-rappel";

export type CallbackRunResult = { plan: CallbackPlan; envois: Array<{ etape: string } & CallbackSendResult> };

export async function handleCallbackAlert(p: { leadId: string; step: StepTools; deps: CallbackDeps }): Promise<CallbackRunResult> {
  const plan = await p.step.run("plan", () => planCallbackAlert(p.deps.db, p.leadId));
  const envois: CallbackRunResult["envois"] = [];
  if (!plan.send) return { plan, envois };

  envois.push({ etape: "alerte", ...(await p.step.run("alerte", () => sendCallbackAlert(p.deps, { leadId: p.leadId, kind: "alerte" }))) });

  const receivedAt = Date.parse(plan.receivedAt);
  for (const minutes of plan.relances) {
    await p.step.sleepUntil(`attente-${minutes}-min`, new Date(receivedAt + minutes * 60_000).toISOString());
    const result = await p.step.run(`relance-${minutes}-min`, () =>
      sendCallbackAlert(p.deps, { leadId: p.leadId, kind: "relance", minutes }),
    );
    envois.push({ etape: `relance-${minutes}-min`, ...result });
    // Quelqu'un a rappelé (ou la demande a disparu) : plus aucune relance.
    if (result.status === "deja_rappele" || result.status === "introuvable") break;
  }
  return { plan, envois };
}

const LeadEventData = z.object({ leadId: z.uuid() });

export function toCallbackDeps(): CallbackDeps {
  const runtime = createRuntimeDeps();
  return {
    db: runtime.db,
    telegram: runtime.telegram,
    whatsapp: createWhatsAppClient(),
    appUrl: runtime.appUrl,
    now: runtime.now,
    reportError: runtime.reportError,
  };
}

export function createCallbackFunction(getDeps: () => CallbackDeps = toCallbackDeps) {
  return inngest.createFunction(
    {
      id: CALLBACK_FUNCTION_ID,
      name: "Alerte de rappel (nouvelle demande)",
      triggers: [leadReceived],
      // Une seule exécution active par demande (une réémission attend, puis voit l'alerte déjà partie).
      concurrency: { limit: 1, key: "event.data.leadId" },
      retries: 3,
      onFailure: async ({ error }) => {
        captureError(error, { source: CALLBACK_FUNCTION_ID });
      },
    },
    async ({ event, step }) => {
      const parsed = LeadEventData.safeParse(event.data);
      if (!parsed.success) throw new NonRetriableError("Événement sans identifiant de demande valide.");
      return handleCallbackAlert({ leadId: parsed.data.leadId, step: toStepTools(step), deps: getDeps() });
    },
  );
}
