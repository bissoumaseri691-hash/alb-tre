/**
 * Instrumentation navigateur (convention Next.js 16) : exécutée avant l'hydratation.
 * Sentry n'est initialisé que si NEXT_PUBLIC_SENTRY_DSN est défini au moment du build.
 * Pas de Session Replay, pas de traçage : seules les erreurs (masquées) sont envoyées.
 *
 * Le SDK est chargé À PART (import dynamique), sans retarder l'affichage : environ 70 Ko
 * compressés en moins sur chaque page du site public (contrôle des performances, sous-étape S3
 * du site). Contrepartie acceptée : une erreur survenue avant son chargement n'est pas remontée
 * (les erreurs du serveur, elles, le sont toujours).
 */
import { publicAppEnv, publicSentryDsn } from "@/lib/observability/public-env";

type SentryModule = typeof import("@sentry/nextjs");

let sentry: SentryModule | null = null;

const dsn = publicSentryDsn();
if (dsn) {
  void Promise.all([import("@sentry/nextjs"), import("@/lib/observability/sentry-options")])
    .then(([Sentry, { buildSentryOptions }]) => {
      Sentry.init(buildSentryOptions({ dsn, environment: publicAppEnv(), runtime: "browser" }));
      sentry = Sentry;
    })
    .catch(() => {
      // Un échec du suivi d'erreurs ne doit jamais empêcher l'application de fonctionner.
    });
}

/** Fil d'Ariane des navigations (sans effet tant que Sentry n'est pas chargé). */
export function onRouterTransitionStart(...args: Parameters<SentryModule["captureRouterTransitionStart"]>): void {
  sentry?.captureRouterTransitionStart(...args);
}
