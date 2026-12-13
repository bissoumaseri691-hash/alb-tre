import { loadPriceGapReport, previousMonthKey } from "@/lib/dashboard/price-gaps";
import { notifyOwners, type NotifyDeps } from "@/lib/notify";
import { captureError } from "@/lib/observability";
import { getSetting } from "@/lib/settings";
import { inngest } from "./client";
import { createRuntimeDeps } from "./deps";
import { toStepTools, type StepTools } from "./steps";

/**
 * Rapport mensuel des écarts de prix (SPEC « Agent 2 », apprentissage) : le 1er du mois à 7 h UTC,
 * un message Telegram aux propriétaires avec le nombre de devis validés le mois précédent et le
 * lien vers `/indicateurs/ecarts?mois=…`. Rien n'est envoyé pour un mois sans devis ni perte.
 */

export const PRICE_GAPS_FUNCTION_ID = "rapport-ecarts-prix";
export const PRICE_GAPS_CRON = "0 7 1 * *";

export type PriceGapsDeps = NotifyDeps & { now: () => Date };

export async function handlePriceGapReport(p: { step: StepTools; deps: PriceGapsDeps }) {
  const summary = await p.step.run("rapport", async () => {
    const { fuseau } = await getSetting(p.deps.db, "horaires");
    const month = previousMonthKey(p.deps.now(), fuseau);
    const report = await loadPriceGapReport(p.deps.db, month);
    return { month, quotes: report.totals.count, modified: report.totals.modified, losses: report.losses.total, proposals: report.proposals.length };
  });
  if (summary.quotes === 0 && summary.losses === 0) return { ...summary, notified: false };
  await p.step.run("notifier", () =>
    notifyOwners(p.deps, { kind: "rapport_ecarts", count: summary.quotes, path: `/indicateurs/ecarts?mois=${summary.month}` }),
  );
  return { ...summary, notified: true };
}

export function createPriceGapsFunction(
  getDeps: () => PriceGapsDeps = () => {
    const d = createRuntimeDeps();
    return { db: d.db, telegram: d.telegram, whatsapp: d.whatsapp, appUrl: d.appUrl, reportError: d.reportError, now: d.now };
  },
) {
  return inngest.createFunction(
    {
      id: PRICE_GAPS_FUNCTION_ID,
      name: "Rapport mensuel des écarts de prix",
      triggers: [{ cron: PRICE_GAPS_CRON }],
      concurrency: { limit: 1 },
      retries: 3,
      onFailure: async ({ error }) => {
        captureError(error, { source: PRICE_GAPS_FUNCTION_ID });
      },
    },
    async ({ step }) => handlePriceGapReport({ step: toStepTools(step), deps: getDeps() }),
  );
}
