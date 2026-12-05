import { z } from "zod";

/**
 * Variables publiques lues dans le NAVIGATEUR (instrumentation-client.ts).
 *
 * Exception assumée à la règle « seul src/lib/env.ts lit process.env » : Next.js
 * n'injecte une variable `NEXT_PUBLIC_*` dans le bundle client que si elle est écrite
 * littéralement `process.env.NEXT_PUBLIC_…` (remplacement à la compilation). Passer
 * par `env()` (qui lit `process.env` en bloc) donnerait toujours `undefined` côté client.
 * Aucune valeur secrète ici : un DSN Sentry est public par nature.
 */

const AppEnvSchema = z.enum(["development", "test", "staging", "production"]);
export type PublicAppEnv = z.infer<typeof AppEnvSchema>;

const DsnSchema = z.url();

/** DSN Sentry du navigateur, ou `undefined` (Sentry désactivé). */
export function publicSentryDsn(): string | undefined {
  const parsed = DsnSchema.safeParse(process.env.NEXT_PUBLIC_SENTRY_DSN);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Environnement côté navigateur : `NEXT_PUBLIC_APP_ENV` (même valeur que `APP_ENV`),
 * à défaut déduit de `NODE_ENV`.
 */
export function publicAppEnv(): PublicAppEnv {
  const parsed = AppEnvSchema.safeParse(process.env.NEXT_PUBLIC_APP_ENV);
  if (parsed.success) return parsed.data;
  return process.env.NODE_ENV === "production" ? "production" : "development";
}
