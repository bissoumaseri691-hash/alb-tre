/**
 * Connexion de test : tests de bout en bout (Playwright) et démonstration locale, SANS projet
 * Supabase. STRICTEMENT hors production.
 *
 * Quand le crochet est actif, l'utilisateur `E2E_AUTH_USER_ID` de la table `users` (existant
 * ET actif) est considéré comme connecté, niveau aal2, sans aucun appel à Supabase :
 * - `getCurrentUser()` / `requireUser()` / `requireOwner()` (session.ts) lisent cette ligne ;
 * - le proxy (proxy-session.ts) laisse passer les requêtes sans session Supabase ;
 * - `/deconnexion` renvoie simplement vers `/connexion`.
 *
 * Le crochet n'est actif que si les TROIS conditions sont réunies :
 *   1. `NODE_ENV !== "production"` — donc jamais dans une application construite par
 *      `next build` (staging, production, `next start`) : seulement `next dev` et Vitest ;
 *   2. `APP_ENV === "test"` ;
 *   3. `E2E_AUTH_USER_ID` est défini (uuid).
 * Dans tous les autres cas, le comportement est exactement celui de la connexion Supabase.
 * Pas d'import `server-only` : ce fichier est aussi compilé avec le proxy.
 */
import { env } from "@/lib/env";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type E2eGuardInput = {
  /** Valeur de NODE_ENV (`production` dans toute application construite par `next build`). */
  nodeEnv: string | null | undefined;
  /** Valeur de APP_ENV. */
  appEnv: string | null | undefined;
  /** Valeur de E2E_AUTH_USER_ID. */
  e2eUserId: string | null | undefined;
};

/**
 * Décision pure (table de vérité testée) : renvoie l'identifiant UNIQUEMENT si
 * `nodeEnv !== "production"` ET `appEnv === "test"` ET `e2eUserId` est un uuid ; sinon `null`.
 */
export function resolveE2eUserId(input: E2eGuardInput): string | null {
  // Casse et espaces ignorés pour « production » : dans le doute, le crochet reste fermé.
  if (typeof input.nodeEnv === "string" && input.nodeEnv.trim().toLowerCase() === "production") return null;
  if (input.appEnv !== "test") return null;
  const id = typeof input.e2eUserId === "string" ? input.e2eUserId.trim() : "";
  return UUID_RE.test(id) ? id : null;
}

/**
 * Identifiant de l'utilisateur de test pour le processus courant, ou `null` (cas normal).
 *
 * EXCEPTION ASSUMÉE à la règle « seul src/lib/env.ts lit process.env » : `process.env.NODE_ENV`
 * est lu ICI, littéralement. Next.js remplace cette expression par sa valeur à la compilation
 * (`"production"` pour `next build`, `"development"` pour `next dev`) : dans une application
 * de production, la première ligne devient `if ("production" === "production") return null;`
 * et tout ce qui suit est du code mort, quelles que soient les variables d'environnement
 * présentes à l'exécution. Passer par `env()` (lecture de `process.env` en bloc, à l'exécution)
 * ne donnerait pas cette garantie.
 */
export function getE2eUserId(): string | null {
  if (process.env.NODE_ENV === "production") return null;
  const e = env();
  return resolveE2eUserId({
    nodeEnv: process.env.NODE_ENV,
    appEnv: e.APP_ENV,
    e2eUserId: e.E2E_AUTH_USER_ID,
  });
}

/** Message de l'erreur levée si du code tente d'utiliser Supabase alors que le crochet est actif. */
export const E2E_SUPABASE_UNAVAILABLE =
  "Connexion de test (E2E_AUTH_USER_ID) : Supabase n'est pas utilisé dans ce mode, cette action est indisponible.";

/**
 * Remplaçant du client Supabase quand le crochet est actif : aucune connexion n'est créée, et
 * toute utilisation (`.auth`, `.from`…) lève une erreur explicite plutôt que d'appeler Supabase.
 */
export function createUnavailableSupabaseClient<T extends object>(): T {
  return new Proxy({} as T, {
    get(_target, prop) {
      // `await`, sérialisation et inspection lisent `then` ou des symboles : pas une utilisation.
      if (typeof prop === "symbol" || prop === "then" || prop === "toJSON") return undefined;
      throw new Error(E2E_SUPABASE_UNAVAILABLE);
    },
  });
}
