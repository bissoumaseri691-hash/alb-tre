import { scrubRecord, scrubText } from "./scrub";

/**
 * Remontée d'erreurs, indépendante du SDK : les dépendances (Sentry, console) sont
 * injectées, ce qui permet de tester sans réseau. `index.ts` branche les vraies.
 */

/** Ce dont le rapporteur a besoin du SDK de suivi d'erreurs. */
export type ErrorSink = {
  /** Vrai si le SDK est initialisé (DSN présent). Sinon : aucun envoi. */
  isEnabled(): boolean;
  captureException(error: Error, context: { extra: Record<string, unknown> }): unknown;
};

export type ErrorLogger = { error: (...args: unknown[]) => void };

export type CaptureError = (err: unknown, context?: Record<string, unknown>) => void;

/** Profondeur maximale de la chaîne `cause` recopiée. */
const MAX_CAUSE_DEPTH = 5;

/**
 * Exceptions de contrôle de Next.js (`redirect()`, `notFound()`, rendu dynamique…) :
 * ce ne sont pas des erreurs, on ne les remonte jamais.
 */
const NEXT_CONTROL_FLOW_DIGESTS = [
  "NEXT_REDIRECT",
  "NEXT_HTTP_ERROR_FALLBACK",
  "NEXT_NOT_FOUND",
  "DYNAMIC_SERVER_USAGE",
  "BAILOUT_TO_CLIENT_SIDE_RENDERING",
];

export function isNextControlFlowError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const digest = (err as { digest?: unknown }).digest;
  return typeof digest === "string" && NEXT_CONTROL_FLOW_DIGESTS.some((d) => digest.startsWith(d));
}

function stringifyThrown(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * Copie masquée d'une valeur levée : toujours une instance d'`Error`, avec le même nom,
 * un message et une pile masqués, le `digest` de Next.js et la chaîne `cause` (masquée).
 * L'original n'est jamais modifié ni transmis.
 */
export function sanitizeError(err: unknown, depth = 0): Error {
  const source = err instanceof Error ? err : null;
  const safe = new Error(scrubText(source ? source.message : stringifyThrown(err)));
  safe.name = source?.name ?? "ValeurLevee";
  safe.stack = source?.stack ? scrubText(source.stack) : undefined;
  const digest = (err as { digest?: unknown } | null)?.digest;
  if (typeof digest === "string") (safe as Error & { digest?: string }).digest = digest;
  // Code technique court (ex. ECONNRESET, CONNECTION_CLOSED, 57P01) : jamais une donnée personnelle.
  const code = (source as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^[A-Za-z0-9_]{1,40}$/.test(code)) (safe as Error & { code?: string }).code = code;
  if (source && source.cause !== undefined && depth < MAX_CAUSE_DEPTH) {
    safe.cause = sanitizeError(source.cause, depth + 1);
  }
  return safe;
}

/** « Nom: message » de chaque cause (déjà masquée par `sanitizeError`), de la plus proche à la plus lointaine. */
function causeChain(err: Error): string[] {
  const out: string[] = [];
  let current: unknown = err.cause;
  while (current instanceof Error && out.length < MAX_CAUSE_DEPTH) {
    const code = (current as Error & { code?: unknown }).code;
    out.push(`${current.name}: ${current.message}${typeof code === "string" ? ` (${code})` : ""}`);
    current = current.cause;
  }
  return out;
}

/**
 * Fabrique `captureError(err, context?)` :
 * - masque le message, la pile et le contexte (emails, téléphones, secrets…) ;
 * - écrit une ligne `console.error` masquée ;
 * - transmet à Sentry seulement si le SDK est actif (sans DSN : aucun envoi).
 * Ne lève jamais : la remontée d'une erreur ne doit pas en créer une autre.
 */
export function createErrorReporter(deps: { sink: ErrorSink | null; logger: ErrorLogger }): CaptureError {
  return function captureError(err: unknown, context?: Record<string, unknown>): void {
    if (isNextControlFlowError(err)) return;

    let safeError: Error;
    let safeContext: Record<string, unknown>;
    try {
      safeError = sanitizeError(err);
      safeContext = context ? scrubRecord(context) : {};
    } catch {
      safeError = new Error("Erreur impossible à décrire");
      safeContext = {};
    }

    try {
      const digest = (safeError as Error & { digest?: string }).digest;
      const causes = causeChain(safeError);
      deps.logger.error(`[erreur] ${safeError.name}: ${safeError.message}`, {
        ...(digest ? { digest } : {}),
        // Sans Sentry, la vraie raison (ex. connexion à la base coupée, sous « Failed query ») n'apparaît que là.
        ...(causes.length > 0 ? { causes } : {}),
        ...(Object.keys(safeContext).length > 0 ? { contexte: safeContext } : {}),
        ...(safeError.stack ? { pile: safeError.stack } : {}),
      });
    } catch {
      // Journal indisponible : on n'interrompt pas le traitement.
    }

    try {
      if (deps.sink?.isEnabled()) {
        deps.sink.captureException(safeError, { extra: safeContext });
      }
    } catch {
      // SDK en panne : l'erreur reste visible dans le journal ci-dessus.
    }
  };
}
