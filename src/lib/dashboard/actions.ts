import "server-only";
import { captureError, isNextControlFlowError } from "@/lib/observability";
import { actionError, type ActionResult } from "./context";

/** Message affiché quand une action échoue pour une raison technique. */
export const TECHNICAL_ERROR = "Une erreur technique est survenue. Réessayez dans un instant.";

/**
 * Exécute le corps d'une action serveur : une erreur inattendue est signalée (masquée) et
 * rendue comme un `ActionResult` lisible. Les redirections et 404 de Next passent.
 * La barrière d'accès reste la PREMIÈRE instruction de l'action, avant cet appel.
 */
export async function runAction(source: string, body: () => Promise<ActionResult>): Promise<ActionResult> {
  try {
    return await body();
  } catch (err) {
    if (isNextControlFlowError(err)) throw err;
    captureError(err, { source });
    return actionError(TECHNICAL_ERROR);
  }
}
