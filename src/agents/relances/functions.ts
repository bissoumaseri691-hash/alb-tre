/**
 * Câblage Inngest de l'agent 3 : une vérification toutes les heures (minute 5). Chaque devis à
 * suivre est une étape (`relance-<id>`) dont la sortie ne contient que des statuts. Les relances
 * sont idempotentes (marqueurs et clés de message) : une vérification rejouée ne renvoie rien.
 */
import { createRuntimeDeps, type RuntimeDeps } from "@/inngest/deps";
import { inngest } from "@/inngest/client";
import { toStepTools, type StepTools } from "@/inngest/steps";
import { captureError } from "@/lib/observability";
import { findQuotesToFollowUp, runQuoteFollowUp } from "./followup";
import type { FollowUpStatus, RelancesDeps } from "./types";

export const RELANCES_FUNCTION_ID = "relances-devis";
export const RELANCES_CRON = "5 * * * *";

export async function handleQuoteFollowUps(p: { step: StepTools; deps: RelancesDeps }): Promise<Partial<Record<FollowUpStatus, number>>> {
  const quoteIds = await p.step.run("trouver", () => findQuotesToFollowUp(p.deps));
  const counts: Partial<Record<FollowUpStatus, number>> = {};
  for (const quoteId of quoteIds) {
    const result = await p.step.run(`relance-${quoteId}`, () => runQuoteFollowUp(p.deps, quoteId));
    counts[result.status] = (counts[result.status] ?? 0) + 1;
  }
  return counts;
}

export function createRelancesFunction(getDeps: () => RuntimeDeps = createRuntimeDeps) {
  return inngest.createFunction(
    {
      id: RELANCES_FUNCTION_ID,
      name: "Agent 3 — relances des devis envoyés",
      triggers: [{ cron: RELANCES_CRON }],
      concurrency: { limit: 1 },
      retries: 3,
      onFailure: async ({ error }) => {
        captureError(error, { source: RELANCES_FUNCTION_ID });
      },
    },
    async ({ step }) => {
      const d = getDeps();
      return handleQuoteFollowUps({
        step: toStepTools(step),
        deps: { db: d.db, messaging: d.messaging, telegram: d.telegram, appUrl: d.appUrl, now: d.now, reportError: d.reportError },
      });
    },
  );
}
