/**
 * Instrumentation serveur (convention Next.js 16 : `register` appelé une fois au
 * démarrage de chaque instance, `onRequestError` pour les erreurs serveur).
 * Doc vérifiée : node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/instrumentation.md
 * et https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/
 */
import * as Sentry from "@sentry/nextjs";

export async function register(): Promise<void> {
  // `NEXT_RUNTIME` est fourni par Next.js (pas une variable de configuration).
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("../sentry.server.config");
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("../sentry.edge.config");
  }
}

/**
 * Erreurs des Server Components, routes, actions et du proxy. Sans DSN, Sentry n'est
 * pas initialisé et cet appel ne fait rien. Les événements passent par `beforeSend`
 * (masquage des données personnelles).
 */
export const onRequestError = Sentry.captureRequestError;
