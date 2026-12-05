import { NonRetriableError } from "inngest";
import { z } from "zod";
import { isNonRetriable } from "@/agents/collecte";
import { applyAdDecision, type ApplyOutcome } from "@/agents/pub/apply";
import {
  ApprovalNotFoundError,
  ApprovalValidationError,
  processApprovalDecision,
  type ApprovalProcessingResult,
  type ProcessApprovalDeps,
} from "@/lib/approvals";
import { createMetaAdsWriter } from "@/lib/meta/ads-write";
import { isMetaAdsConfigured } from "@/lib/meta/ads";
import { notifyOwners, type NotifyDeps } from "@/lib/notify";
import { captureError } from "@/lib/observability";
import { approvalDecided, inngest } from "./client";
import { createRuntimeDeps, type RuntimeDeps } from "./deps";
import { failFastOn, toStepTools, type StepTools } from "./steps";

/**
 * Suite d'une décision de la file « À valider » (événement `validation/decision`, émis par
 * l'action serveur après `decideApproval`) : le message validé part (ou est bloqué).
 * `processApprovalDecision` est idempotent : un rejeu ne renvoie jamais un message déjà parti.
 * Proposition de l'agent 4 validée : appliquée chez Meta par `applyAdDecision` (phase 4d,
 * rejouable : une pub déjà créée n'est jamais recréée).
 */

export const VALIDATION_FUNCTION_ID = "validation-traiter-decision";

/** Écran où l'équipe retrouve un message validé qui n'est pas parti. */
const APPROVALS_PATH = "/a-valider";

const ApprovalEventData = z.object({ approvalId: z.uuid() });

/** Erreurs définitives : validation introuvable ou incohérente, configuration d'envoi absente… */
function isDefinitive(err: unknown): boolean {
  return err instanceof ApprovalNotFoundError || err instanceof ApprovalValidationError || isNonRetriable(err);
}

export async function handleApprovalDecided(p: {
  approvalId: string;
  step: StepTools;
  deps: ProcessApprovalDeps;
  /** Application chez Meta d'une proposition de l'agent 4 (absente : rien n'est appliqué). */
  applyAd?: (approvalId: string) => Promise<ApplyOutcome>;
}): Promise<ApprovalProcessingResult & { pub?: ApplyOutcome }> {
  const { approvalId, step, deps, applyAd } = p;
  const result = await step.run("traiter-decision", () => failFastOn(isDefinitive, () => processApprovalDecision(deps, approvalId)));
  if (result.outcome !== "ignore" || !applyAd) return result;
  const pub = await step.run("appliquer-pub", () => failFastOn(isDefinitive, () => applyAd(approvalId)));
  return pub.outcome === "ignore" ? result : { ...result, pub };
}

/** Échec définitif : Sentry (message masqué) et propriétaires prévenus. Ne lève jamais. */
export async function handleApprovalFailure(p: { error: unknown; getDeps: () => NotifyDeps }): Promise<void> {
  captureError(p.error, { source: VALIDATION_FUNCTION_ID });
  try {
    await notifyOwners(p.getDeps(), { kind: "erreur_agent", firstName: null, service: null, path: APPROVALS_PATH });
  } catch (err) {
    captureError(err, { source: VALIDATION_FUNCTION_ID, etape: "notification" });
  }
}

export function createValidationFunction(getDeps: () => RuntimeDeps = createRuntimeDeps) {
  return inngest.createFunction(
    {
      id: VALIDATION_FUNCTION_ID,
      name: "File « À valider » — traiter une décision",
      triggers: [approvalDecided],
      concurrency: { limit: 1, key: "event.data.approvalId" },
      retries: 5,
      onFailure: async ({ error }) => handleApprovalFailure({ error, getDeps }),
    },
    async ({ event, step }) => {
      const parsed = ApprovalEventData.safeParse(event.data);
      if (!parsed.success) throw new NonRetriableError("Événement sans identifiant de validation valide.");
      const deps = getDeps();
      return handleApprovalDecided({
        approvalId: parsed.data.approvalId,
        step: toStepTools(step),
        deps: { db: deps.db, messaging: deps.messaging },
        applyAd: (id) => applyAdDecision({ db: deps.db, writer: createMetaAdsWriter(), writerConfigured: isMetaAdsConfigured(), now: deps.now }, id),
      });
    },
  );
}
