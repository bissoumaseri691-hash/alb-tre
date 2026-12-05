/**
 * Instrumentation navigateur (convention Next.js 16) : exécutée avant l'hydratation.
 * Sentry n'est initialisé que si NEXT_PUBLIC_SENTRY_DSN est défini au moment du build.
 * Pas de Session Replay, pas de traçage : seules les erreurs (masquées) sont envoyées.
 */
import * as Sentry from "@sentry/nextjs";
import { publicAppEnv, publicSentryDsn } from "@/lib/observability/public-env";
import { buildSentryOptions } from "@/lib/observability/sentry-options";

const dsn = publicSentryDsn();
if (dsn) {
  try {
    Sentry.init(buildSentryOptions({ dsn, environment: publicAppEnv(), runtime: "browser" }));
  } catch {
    // Un échec du suivi d'erreurs ne doit jamais empêcher l'application de démarrer.
  }
}

/** Fil d'Ariane des navigations (sans effet tant que Sentry n'est pas initialisé). */
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
