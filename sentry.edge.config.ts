/**
 * Initialisation de Sentry pour le runtime edge (routes ou proxy configurés en edge).
 * Importé par src/instrumentation.ts (`register`). Avec Next.js 16, `proxy.ts` tourne
 * par défaut sur Node.js : ce fichier ne sert que si une route choisit le runtime edge.
 *
 * Activé seulement si SENTRY_DSN (ou, à défaut, NEXT_PUBLIC_SENTRY_DSN) est défini.
 */
import * as Sentry from "@sentry/nextjs";
import { env } from "@/lib/env";
import { buildSentryOptions } from "@/lib/observability/sentry-options";

function initEdgeSentry(): void {
  let config: ReturnType<typeof env>;
  try {
    config = env();
  } catch (err) {
    console.error("[sentry] désactivé :", err instanceof Error ? err.message : "configuration invalide");
    return;
  }
  const dsn = config.SENTRY_DSN || config.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  Sentry.init(buildSentryOptions({ dsn, environment: config.APP_ENV, runtime: "edge" }));
}

initEdgeSentry();
