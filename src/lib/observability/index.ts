import * as Sentry from "@sentry/nextjs";
import { createErrorReporter, type CaptureError } from "./report";

/**
 * Observabilité : remontée d'erreurs masquée (Sentry + console).
 *
 * Utilisable côté serveur, edge et navigateur (pas de `server-only`).
 * Sans DSN configuré, Sentry n'est pas initialisé : `captureError` écrit seulement
 * une ligne masquée dans la console.
 */

export {
  REDACTED,
  classifyKey,
  scrubBreadcrumb,
  scrubEvent,
  scrubLog,
  scrubRecord,
  scrubText,
  scrubValue,
} from "./scrub";
export { createErrorReporter, isNextControlFlowError, sanitizeError } from "./report";
export type { CaptureError, ErrorLogger, ErrorSink } from "./report";
export { buildSentryOptions } from "./sentry-options";
export type { SentryBaseOptions, SentryRuntime } from "./sentry-options";

/**
 * Signale une erreur : message, pile et contexte masqués (emails, téléphones,
 * secrets), journal console masqué, puis envoi à Sentry si le DSN est configuré.
 *
 * Exemple : `captureError(err, { agent: "collecte", leadId })`
 * Ne jamais mettre de secret dans le contexte, même s'il serait masqué.
 */
export const captureError: CaptureError = createErrorReporter({
  sink: {
    isEnabled: () => Sentry.getClient() !== undefined,
    captureException: (error, context) => Sentry.captureException(error, context),
  },
  logger: console,
});

/**
 * Vide la file d'envoi Sentry (fonctions courtes, scripts) avant la fin du processus.
 * Renvoie `true` sans rien faire si Sentry n'est pas initialisé.
 */
export async function flushErrors(timeoutMs = 2000): Promise<boolean> {
  if (Sentry.getClient() === undefined) return true;
  return Sentry.flush(timeoutMs);
}
