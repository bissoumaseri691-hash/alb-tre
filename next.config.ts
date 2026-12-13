import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

/**
 * Cache Components volontairement désactivé : tout le tableau de bord dépend de
 * l'utilisateur connecté (données clients), on reste sur le rendu dynamique
 * classique. Ne jamais mettre en cache des données de leads/contacts.
 */
const nextConfig: NextConfig = {
  cacheComponents: false,
  // Les paquets serveur lourds ou natifs ne doivent pas être bundlés.
  serverExternalPackages: ["postgres", "@electric-sql/pglite", "nodemailer", "imapflow", "mailparser"],
  poweredByHeader: false,
  experimental: {
    serverActions: {
      // Photos du formulaire /demande (4 Mo au total) : la limite par défaut (1 Mo) les refuserait.
      // Doit rester égal à SITE_FORM_BODY_SIZE_LIMIT (src/lib/forms/shared.ts), vérifié par un test.
      bodySizeLimit: "5mb",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

/**
 * Sentry (@sentry/nextjs 11, doc « Manual Setup » vérifiée) : instrumentation au build
 * et envoi des source maps.
 * - org, projet et jeton sont lus par le plugin dans SENTRY_ORG, SENTRY_PROJECT et
 *   SENTRY_AUTH_TOKEN (variables de BUILD uniquement, jamais exposées au navigateur).
 *   Sans jeton (CI, développement), l'envoi est simplement ignoré avec un avertissement.
 * - Les source maps du navigateur sont supprimées après envoi : jamais servies en public.
 * - `telemetry: false` : le plugin n'envoie pas ses propres statistiques à Sentry.
 * - Pas de `tunnelRoute` : il faudrait l'exclure du proxy d'authentification ; à
 *   envisager seulement si les bloqueurs de publicité gênent la remontée des erreurs.
 */
export default withSentryConfig(nextConfig, {
  telemetry: false,
  widenClientFileUpload: true,
  sourcemaps: {
    deleteSourcemapsAfterUpload: true,
  },
});
