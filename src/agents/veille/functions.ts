/**
 * Câblage Inngest de l'agent 5 : chaque matin (5 h 30 UTC), collecte, une étape de
 * notation par nouveau prospect, puis digest. Sorties d'étapes : identifiants et compteurs.
 */
import { createRuntimeDeps, type RuntimeDeps } from "@/inngest/deps";
import { inngest } from "@/inngest/client";
import { toStepTools, type StepTools } from "@/inngest/steps";
import { captureError } from "@/lib/observability";
import { collectProspects, scoreProspect, sendDigest, type VeilleDeps } from "./run";

export const VEILLE_FUNCTION_ID = "veille-quotidienne";
/**
 * 5 h 30 UTC : 6 h 30 l'hiver, 7 h 30 l'été à Paris. Volontairement sans préfixe de fuseau
 * (« TZ=… ») : sa prise en charge par Inngest n'a pas pu être vérifiée, et une syntaxe refusée
 * bloquerait la synchronisation de toutes les fonctions.
 */
export const VEILLE_CRON = "30 5 * * *";

export async function handleDailyVeille(p: { step: StepTools; deps: VeilleDeps }) {
  const collected = await p.step.run("collecte", () => collectProspects(p.deps));
  if (collected.status !== "ok") return { statut: collected.status };
  let scored = 0;
  for (const leadId of collected.newLeadIds) {
    const r = await p.step.run(`notation-${leadId}`, () => scoreProspect(p.deps, leadId));
    if (r.status === "ok") scored += 1;
  }
  const { digest } = await p.step.run("digest", () => sendDigest(p.deps, collected.newLeadIds));
  return { statut: "ok", nouveaux: collected.newLeadIds.length, notes: scored, digest, sources: collected.sources };
}

export function createVeilleFunction(getDeps: () => RuntimeDeps = createRuntimeDeps) {
  return inngest.createFunction(
    {
      id: VEILLE_FUNCTION_ID,
      name: "Agent 5 — veille B2B quotidienne",
      triggers: [{ cron: VEILLE_CRON }],
      concurrency: { limit: 1 },
      retries: 2,
      onFailure: async ({ error }) => {
        captureError(error, { source: VEILLE_FUNCTION_ID });
      },
    },
    async ({ step }) => {
      const d = getDeps();
      return handleDailyVeille({
        step: toStepTools(step),
        deps: { db: d.db, llm: d.llm, geocoder: d.geocoder, fetch: (url, init) => fetch(url, init), telegram: d.telegram, appUrl: d.appUrl, now: d.now, reportError: d.reportError },
      });
    },
  );
}
