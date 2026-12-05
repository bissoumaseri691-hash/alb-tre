import { NonRetriableError } from "inngest";
import { z } from "zod";
import { isNonRetriable } from "@/agents/collecte";
import {
  ApprovalNotFoundError,
  ApprovalValidationError,
  processApprovalDecision,
  type ApprovalProcessingResult,
  type ProcessApprovalDeps,
} from "@/lib/approvals";
import { notifyOwners, type NotifyDeps } from "@/lib/notify";
import { captureError } from "@/lib/observability";
import { approvalDecided, inngest } from "./client";
import { createRuntimeDeps, type RuntimeDeps } from "./deps";
import { failFastOn, toStepTools, type StepTools } from "./steps";

/**
 * Suite d'une décision de la file « À valider » (événement `validation/decision`, émis par
 * l'action serveur après `decideApproval`) : le message validé part (ou est bloqué).
 * `processApprovalDecision` est idempotent : un rejeu ne renvoie jamais un message déjà parti.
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
}): Promise<ApprovalProcessingResult> {
  const { approvalId, step, deps } = p;
  return step.run("traiter-decision", () => failFastOn(isDefinitive, () => processApprovalDecision(deps, approvalId)));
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
      });
    },
  );
}
