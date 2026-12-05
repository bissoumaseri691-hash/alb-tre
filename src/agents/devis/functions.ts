/**
 * Câblage Inngest de l'agent 2 : coquilles fines, un `step.run` par étape du cœur, sorties
 * limitées aux identifiants et statuts. Les gestionnaires (`handle…`) reçoivent un `step` minimal
 * et leurs dépendances : les tests les exécutent avec un faux `step`.
 */
import { NonRetriableError } from "inngest";
import { z } from "zod";
import { isNonRetriable } from "@/agents/collecte/failure";
import { inngest, leadQualified } from "@/inngest/client";
import { createRuntimeDeps, type RuntimeDeps } from "@/inngest/deps";
import { failFastOn, toStepTools, type StepTools } from "@/inngest/steps";
import { captureError } from "@/lib/observability";
import { checkDevisControl } from "./control";
import { recordDevisFailure } from "./failure";
import { prepareQuoteStep } from "./prepare";
import { writeQuoteTextStep } from "./redaction";
import { findQualifiedLeadsWithoutQuote } from "./safety";
import { submitQuoteStep } from "./submit";
import type { DevisDeps, DevisNotifyingDeps, DevisRunResult } from "./types";

export const DEVIS_FUNCTION_IDS = {
  preparer: "devis-preparer",
  surveillance: "devis-surveillance",
} as const;

/** Âge minimal d'une qualification sans devis avant renvoi par le filet de sécurité. */
export const QUOTE_REPROCESS_AFTER_MINUTES = 10;
export const QUOTE_SURVEILLANCE_CRON = "*/10 * * * *";

/** Identifiant de l'événement renvoyé par le filet de sécurité (un seul renvoi par demande). */
export function quoteReprocessEventId(leadId: string): string {
  return `lead-qualifie-${leadId}-reprise-devis`;
}

const LeadEventData = z.object({ leadId: z.uuid() });

export async function handleLeadQualified(p: { leadId: string; step: StepTools; deps: DevisDeps }): Promise<DevisRunResult> {
  const { leadId, step, deps } = p;
  const run = <T>(id: string, fn: () => Promise<T>) => step.run(id, () => failFastOn(isNonRetriable, fn));

  const control = await run("controle", () => checkDevisControl(deps, leadId));
  if (!control.canRun) return { outcome: "bloque" };
  const prepared = await run("calcul", () => prepareQuoteStep(deps, leadId));
  const quoteId = prepared.quoteId;
  if (!quoteId) return { outcome: prepared.status };
  const redaction = await run("redaction", () => writeQuoteTextStep(deps, quoteId));
  const submitted = await run("validation", () => submitQuoteStep(deps, quoteId));
  return { outcome: submitted.status, quoteId, redaction: redaction.status };
}

export async function handleQuoteSurveillance(p: { step: StepTools; deps: Pick<DevisDeps, "db" | "now"> }): Promise<{ renvoyees: number }> {
  const leadIds = await p.step.run("trouver", () => findQualifiedLeadsWithoutQuote(p.deps, QUOTE_REPROCESS_AFTER_MINUTES));
  if (leadIds.length > 0) {
    await p.step.sendEvent(
      "renvoyer",
      leadIds.map((leadId) => leadQualified.create({ leadId }, { id: quoteReprocessEventId(leadId) })),
    );
  }
  return { renvoyees: leadIds.length };
}

export async function handleDevisFailure(p: { leadId: string | null; error: unknown; getDeps: () => DevisNotifyingDeps }): Promise<void> {
  let deps: DevisNotifyingDeps;
  try {
    deps = p.getDeps();
  } catch (err) {
    captureError(err, { source: "devis.onFailure", etape: "dependances" });
    captureError(p.error, { source: "devis.onFailure", etape: "erreur_initiale" });
    return;
  }
  await recordDevisFailure(deps, p.leadId, p.error);
}

function failedLeadId(failure: { data: { event: { data?: unknown } } }): string | null {
  const parsed = LeadEventData.safeParse(failure.data.event.data);
  return parsed.success ? parsed.data.leadId : null;
}

export function createDevisFunctions(getDeps: () => RuntimeDeps = createRuntimeDeps) {
  const onFailure = async ({ event, error }: { event: { data: { event: { data?: unknown } } }; error: Error }) =>
    handleDevisFailure({ leadId: failedLeadId(event), error, getDeps });

  const preparer = inngest.createFunction(
    {
      id: DEVIS_FUNCTION_IDS.preparer,
      name: "Agent 2 — préparer le pré-devis",
      triggers: [leadQualified],
      concurrency: { limit: 1, key: "event.data.leadId" },
      retries: 4,
      onFailure,
    },
    async ({ event, step }) => {
      const parsed = LeadEventData.safeParse(event.data);
      if (!parsed.success) throw new NonRetriableError("Événement sans identifiant de demande valide.");
      return handleLeadQualified({ leadId: parsed.data.leadId, step: toStepTools(step), deps: getDeps() });
    },
  );

  const surveillance = inngest.createFunction(
    {
      id: DEVIS_FUNCTION_IDS.surveillance,
      name: "Agent 2 — filet de sécurité",
      triggers: [{ cron: QUOTE_SURVEILLANCE_CRON }],
      concurrency: { limit: 1 },
      retries: 2,
      onFailure,
    },
    async ({ step }) => handleQuoteSurveillance({ step: toStepTools(step), deps: getDeps() }),
  );

  return [preparer, surveillance];
}
