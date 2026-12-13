/**
 * Câblage Inngest de l'agent 4 (lecture) : un passage par heure (minute 15). Tout est rejouable :
 * les résultats sont mis à jour sans doublon, les alertes et le rapport ont leur marqueur.
 */
import { createRuntimeDeps } from "@/inngest/deps";
import { inngest } from "@/inngest/client";
import { toStepTools, type StepTools } from "@/inngest/steps";
import { createMetaAdsClient, isMetaAdsConfigured } from "@/lib/meta/ads";
import { createMetaCapiClient, isMetaCapiConfigured, type MetaCapiClient } from "@/lib/meta/capi";
import { captureError } from "@/lib/observability";
import { runCrmConversions, type ConversionsResult } from "./conversions";
import { runAdsMonitor, type MonitorResult, type PubDeps } from "./monitor";
import { runWeeklyAdProposals, type ProposalsDeps, type ProposalsResult } from "./proposals";

export type PubRuntimeDeps = PubDeps & { capi: MetaCapiClient; capiConfigured: boolean };

export const PUB_MONITOR_FUNCTION_ID = "pub-surveillance";
export const PUB_MONITOR_CRON = "15 * * * *";

export async function handleAdsMonitor(p: { step: StepTools; deps: PubRuntimeDeps }): Promise<{ lecture: MonitorResult; conversions: ConversionsResult }> {
  const lecture = await p.step.run("surveiller", () => runAdsMonitor(p.deps));
  // Boucle de résultats (API Conversions) : indépendante de la lecture (autre jeton).
  const conversions = await p.step.run("conversions", () => runCrmConversions(p.deps));
  return { lecture, conversions };
}

export function createPubMonitorFunction(
  getDeps: () => PubRuntimeDeps = () => {
    const d = createRuntimeDeps();
    return {
      db: d.db,
      ads: createMetaAdsClient(),
      adsConfigured: isMetaAdsConfigured(),
      capi: createMetaCapiClient(),
      capiConfigured: isMetaCapiConfigured(),
      telegram: d.telegram,
      whatsapp: d.whatsapp,
      appUrl: d.appUrl,
      now: d.now,
      reportError: (err, context) => captureError(err, context),
    };
  },
) {
  return inngest.createFunction(
    {
      id: PUB_MONITOR_FUNCTION_ID,
      name: "Agent 4 — résultats publicitaires, alertes et rapport quotidien",
      triggers: [{ cron: PUB_MONITOR_CRON }],
      concurrency: { limit: 1 },
      retries: 3,
      onFailure: async ({ error }) => {
        captureError(error, { source: PUB_MONITOR_FUNCTION_ID });
      },
    },
    async ({ step }) => handleAdsMonitor({ step: toStepTools(step), deps: getDeps() }),
  );
}

export const PUB_PROPOSALS_FUNCTION_ID = "pub-propositions";
/** Le lundi à 6 h 30 UTC (7 h 30 l'hiver, 8 h 30 l'été à Paris). */
export const PUB_PROPOSALS_CRON = "30 6 * * 1";

export async function handleAdProposals(p: { step: StepTools; deps: ProposalsDeps }): Promise<ProposalsResult> {
  return p.step.run("proposer", () => runWeeklyAdProposals(p.deps));
}

export function createPubProposalsFunction(
  getDeps: () => ProposalsDeps = () => {
    const d = createRuntimeDeps();
    return {
      db: d.db,
      ads: createMetaAdsClient(),
      adsConfigured: isMetaAdsConfigured(),
      llm: d.llm,
      telegram: d.telegram,
      whatsapp: d.whatsapp,
      appUrl: d.appUrl,
      now: d.now,
      reportError: (err, context) => captureError(err, context),
    };
  },
) {
  return inngest.createFunction(
    {
      id: PUB_PROPOSALS_FUNCTION_ID,
      name: "Agent 4 — propositions de la semaine (couper, variantes de texte)",
      triggers: [{ cron: PUB_PROPOSALS_CRON }],
      concurrency: { limit: 1 },
      retries: 2,
      onFailure: async ({ error }) => {
        captureError(error, { source: PUB_PROPOSALS_FUNCTION_ID });
      },
    },
    async ({ step }) => handleAdProposals({ step: toStepTools(step), deps: getDeps() }),
  );
}
