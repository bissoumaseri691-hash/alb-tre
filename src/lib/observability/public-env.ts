/**
 * Variables publiques lues dans le NAVIGATEUR (instrumentation-client.ts).
 *
 * Exception assumée à la règle « seul src/lib/env.ts lit process.env » : Next.js
 * n'injecte une variable `NEXT_PUBLIC_*` dans le bundle client que si elle est écrite
 * littéralement `process.env.NEXT_PUBLIC_…` (remplacement à la compilation). Passer
 * par `env()` (qui lit `process.env` en bloc) donnerait toujours `undefined` côté client.
 * Aucune valeur secrète ici : un DSN Sentry est public par nature.
 * Sans Zod : ce fichier est chargé sur toutes les pages, dans le navigateur.
 */

const PUBLIC_APP_ENVS = ["development", "test", "staging", "production"] as const;
export type PublicAppEnv = (typeof PUBLIC_APP_ENVS)[number];

function isPublicAppEnv(value: unknown): value is PublicAppEnv {
  return typeof value === "string" && (PUBLIC_APP_ENVS as readonly string[]).includes(value);
}

/** DSN Sentry du navigateur (adresse https ou http valide), ou `undefined` (Sentry désactivé). */
export function publicSentryDsn(): string | undefined {
  const value = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Environnement côté navigateur : `NEXT_PUBLIC_APP_ENV` (même valeur que `APP_ENV`),
 * à défaut déduit de `NODE_ENV`.
 */
export function publicAppEnv(): PublicAppEnv {
  const value = process.env.NEXT_PUBLIC_APP_ENV;
  if (isPublicAppEnv(value)) return value;
  return process.env.NODE_ENV === "production" ? "production" : "development";
}
