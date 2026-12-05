import { checkDevisControl } from "./control";
import { prepareQuoteStep } from "./prepare";
import { writeQuoteTextStep } from "./redaction";
import { submitQuoteStep } from "./submit";
import type { DevisDeps, DevisRunResult } from "./types";

/**
 * Les étapes de l'agent 2 d'un tenant (tests, évaluation). En production, chaque étape est un
 * `step.run` de la fonction Inngest `devis-preparer` (functions.ts).
 */
export async function prepareQuoteForLead(deps: DevisDeps, leadId: string): Promise<DevisRunResult> {
  const control = await checkDevisControl(deps, leadId);
  if (!control.canRun) return { outcome: "bloque" };
  const prepared = await prepareQuoteStep(deps, leadId);
  if (!prepared.quoteId) return { outcome: prepared.status };
  const redaction = await writeQuoteTextStep(deps, prepared.quoteId);
  const submitted = await submitQuoteStep(deps, prepared.quoteId);
  return { outcome: submitted.status, quoteId: prepared.quoteId, redaction: redaction.status };
}
