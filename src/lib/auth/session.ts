import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { evaluateAccess } from "./access";
import { createUnavailableSupabaseClient, getE2eUserId } from "./e2e";
import { loginPath, mfaPath } from "./paths";
import { hasVerifiedTotp, resolveSessionContext, type SessionContext } from "./session-core";
import { createSupabaseServerClient, type SupabaseServerClient } from "./supabase-server";
import type { CurrentUser } from "./types";
import { findAppUserById } from "./users";

/**
 * Barrière d'accès RÉELLE (le proxy n'est qu'optimiste). À appeler dans chaque page,
 * Server Action et Route Handler du tableau de bord :
 *
 *   const user = await requireUser();          // tout utilisateur actif
 *   const owner = await requireOwner();        // propriétaire uniquement
 *   if (!can(user, "leads:edit")) …            // puis droits fins (roles.ts)
 *
 * Ne JAMAIS autoriser une action sur la seule base de `getCurrentUser()` : un propriétaire
 * connecté par mot de passe mais sans double facteur (aal1) y est encore renvoyé.
 *
 * Connexion de test (tests de bout en bout, démonstration locale — voir e2e.ts) : hors
 * production, avec APP_ENV=test et E2E_AUTH_USER_ID, l'utilisateur est la ligne `users`
 * désignée (existante et active), en aal2, sans appel à Supabase ; `supabase` est alors un
 * remplaçant qui lève une erreur à la moindre utilisation.
 */

type AuthContext = SessionContext<SupabaseServerClient>;

/** Contexte mémorisé pour la durée d'un rendu serveur (React `cache`). */
export const getAuthContext = cache(
  async (): Promise<AuthContext> =>
    resolveSessionContext<SupabaseServerClient>({
      // `null` en production : getE2eUserId() lit littéralement process.env.NODE_ENV (e2e.ts).
      e2eUserId: getE2eUserId(),
      createClient: createSupabaseServerClient,
      createUnavailableClient: createUnavailableSupabaseClient,
      loadUser: (id) => findAppUserById(getDb(), id),
    }),
);

/**
 * Utilisateur connecté vérifié côté serveur (jeton vérifié par getClaims, ligne `users`
 * active, niveau aal), ou `null`. Avec la connexion de test (e2e.ts) : la ligne `users`
 * désignée, active, en aal2.
 */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  return (await getAuthContext()).user;
}

export type RequireOptions = {
  /** Chemin où revenir après connexion / double facteur (validé, relatif uniquement). */
  suivant?: string | null;
};

async function enforce(ownerOnly: boolean, opts: RequireOptions): Promise<CurrentUser> {
  const { supabase, user, viaE2eHook } = await getAuthContext();
  const decision = evaluateAccess(user, { ownerOnly, suivant: opts.suivant });
  switch (decision.kind) {
    case "allow":
      return decision.user;
    case "mfa":
      // Impossible avec la connexion de test (toujours aal2) ; par prudence, jamais de Supabase.
      if (viaE2eHook) redirect(loginPath(opts.suivant));
      redirect(mfaPath(await hasVerifiedTotp(supabase.auth), opts.suivant));
    case "login":
    case "forbidden":
      redirect(decision.to);
  }
}

/**
 * Exige un utilisateur actif :
 * - pas de session valide / compte inconnu ou désactivé → /connexion ;
 * - propriétaire sans aal2 → /mfa/enroler (aucun TOTP vérifié) ou /mfa/verifier.
 */
export async function requireUser(opts: RequireOptions = {}): Promise<CurrentUser> {
  return enforce(false, opts);
}

/**
 * Exige le propriétaire (avec aal2). Un employé est redirigé vers /pipeline (choix :
 * redirection plutôt que 404, l'employé connaît l'application et retrouve son espace).
 */
export async function requireOwner(opts: RequireOptions = {}): Promise<CurrentUser> {
  return enforce(true, opts);
}

/** État utile aux pages /mfa/* : utilisateur (même en aal1) et présence d'un TOTP vérifié. */
export async function getMfaPageState(): Promise<{ user: CurrentUser | null; hasVerifiedTotp: boolean }> {
  const { supabase, user, viaE2eHook } = await getAuthContext();
  if (!user) return { user: null, hasVerifiedTotp: false };
  // Connexion de test : session déjà en aal2, aucun facteur à interroger chez Supabase.
  if (viaE2eHook) return { user, hasVerifiedTotp: true };
  return { user, hasVerifiedTotp: await hasVerifiedTotp(supabase.auth) };
}
