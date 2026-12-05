/**
 * Initialisation de Sentry pour le runtime Node.js (Server Components, routes, actions,
 * fonctions Inngest). Importé par src/instrumentation.ts (`register`).
 *
 * Activé seulement si SENTRY_DSN (ou, à défaut, NEXT_PUBLIC_SENTRY_DSN) est défini.
 * Toutes les options de confidentialité sont dans src/lib/observability/sentry-options.ts.
 */
import * as Sentry from "@sentry/nextjs";
import { env } from "@/lib/env";
import { buildSentryOptions } from "@/lib/observability/sentry-options";

function initServerSentry(): void {
  let config: ReturnType<typeof env>;
  try {
    config = env();
  } catch (err) {
    // Configuration invalide : l'application le signalera ailleurs ; on n'empêche pas le démarrage.
    console.error("[sentry] désactivé :", err instanceof Error ? err.message : "configuration invalide");
    return;
  }
  const dsn = config.SENTRY_DSN || config.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  Sentry.init(buildSentryOptions({ dsn, environment: config.APP_ENV, runtime: "nodejs" }));
}

initServerSentry();
