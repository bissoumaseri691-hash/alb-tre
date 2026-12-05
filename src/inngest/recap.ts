import { env } from "@/lib/env";
import { captureError } from "@/lib/observability";
import { runMorningRecap, type RecapDeps, type RecapRunResult } from "@/lib/recap";
import { inngest } from "./client";
import { createRuntimeDeps, type RuntimeDeps } from "./deps";
import { toStepTools, type StepTools } from "./steps";

/**
 * Email récapitulatif du matin. L'heure et le fuseau sont des réglages (`horaires`) : la fonction
 * passe toutes les 15 minutes et n'envoie que lorsqu'un récapitulatif est dû (une fois par jour,
 * voir `lib/recap`). Un passage hors de l'heure ne lit que deux réglages.
 */

export const RECAP_FUNCTION_ID = "notifications-recap-matin";
export const RECAP_CRON = "*/15 * * * *";

/** Variables d'envoi d'email présentes (sinon, aucun essai : l'onglet Notifications le signale). */
export function isEmailConfigured(): boolean {
  const e = env();
  return Boolean(e.RESEND_API_KEY && e.EMAIL_FROM);
}

export function toRecapDeps(deps: RuntimeDeps, emailConfigured: boolean = isEmailConfigured()): RecapDeps {
  return {
    db: deps.db,
    email: deps.messaging.email,
    appUrl: deps.appUrl,
    now: deps.now,
    emailConfigured,
    reportError: deps.reportError,
  };
}

export async function handleMorningRecap(p: { step: StepTools; deps: RecapDeps }): Promise<RecapRunResult> {
  return p.step.run("recap-matin", () => runMorningRecap(p.deps));
}

export function createRecapFunction(getDeps: () => RecapDeps = () => toRecapDeps(createRuntimeDeps())) {
  return inngest.createFunction(
    {
      id: RECAP_FUNCTION_ID,
      name: "Email récapitulatif du matin",
      triggers: [{ cron: RECAP_CRON }],
      // Deux passages ne se chevauchent jamais.
      concurrency: { limit: 1 },
      retries: 2,
      onFailure: async ({ error }) => {
        captureError(error, { source: RECAP_FUNCTION_ID });
      },
    },
    async ({ step }) => handleMorningRecap({ step: toStepTools(step), deps: getDeps() }),
  );
}
