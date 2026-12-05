/**
 * Cœur testable de la session serveur : aucune dépendance à Next.js.
 * `session.ts` construit les vraies dépendances (cookies, base) et appelle ces fonctions.
 */
import { z } from "zod";
import type { LoadAppUser, SessionAuthPort } from "./ports";
import type { AssuranceLevel, CurrentUser } from "./types";

/**
 * Revendications minimales d'un jeton d'utilisateur connecté.
 * `getClaims()` a déjà vérifié la signature (clés asymétriques via JWKS, sinon appel au
 * serveur Auth) : on valide seulement la forme.
 */
const ClaimsSchema = z.object({
  sub: z.uuid(),
  role: z.literal("authenticated"),
  aal: z.string().optional(),
  is_anonymous: z.boolean().optional(),
});

/**
 * Utilisateur connecté vérifié, ou `null` :
 * - pas de session ou jeton invalide/expiré ;
 * - session anonyme ;
 * - pas de ligne `users` ou compte désactivé.
 *
 * aal2 n'est retenu que si le jeton vérifié ET la session (getAuthenticatorAssuranceLevel)
 * l'indiquent tous les deux.
 */
export async function resolveCurrentUser(deps: {
  auth: SessionAuthPort;
  loadUser: LoadAppUser;
}): Promise<CurrentUser | null> {
  const { data, error } = await deps.auth.getClaims();
  if (error || !data) return null;
  const claims = ClaimsSchema.safeParse(data.claims);
  if (!claims.success || claims.data.is_anonymous === true) return null;

  const row = await deps.loadUser(claims.data.sub);
  if (!row || !row.active) return null;

  const level = await deps.auth.mfa.getAuthenticatorAssuranceLevel();
  const sessionLevel = level.error ? null : (level.data?.currentLevel ?? null);
  const aal: AssuranceLevel = claims.data.aal === "aal2" && sessionLevel === "aal2" ? "aal2" : "aal1";

  return { id: row.id, email: row.email, role: row.role, fullName: row.fullName, aal };
}

/**
 * Connexion de test (e2e.ts) : utilisateur de la table `users` désigné par `E2E_AUTH_USER_ID`,
 * en aal2, SANS aucun appel à Supabase. Mêmes exigences que la connexion réelle sur le
 * compte : la ligne `users` doit exister ET être active, sinon `null` (personne n'est connecté).
 */
export async function resolveE2eCurrentUser(deps: {
  userId: string;
  loadUser: LoadAppUser;
}): Promise<CurrentUser | null> {
  const row = await deps.loadUser(deps.userId);
  if (!row || row.active !== true) return null;
  // Garde-fou : la ligne chargée doit être exactement celle demandée.
  if (row.id.toLowerCase() !== deps.userId.toLowerCase()) return null;
  return { id: row.id, email: row.email, role: row.role, fullName: row.fullName, aal: "aal2" };
}

/** Contexte d'authentification d'une requête : client Supabase et utilisateur vérifié. */
export type SessionContext<C> = {
  supabase: C;
  user: CurrentUser | null;
  /** Vrai si l'utilisateur vient de la connexion de test : `supabase` est alors inutilisable. */
  viaE2eHook: boolean;
};

/**
 * Résout l'utilisateur de la requête.
 * - `e2eUserId` défini (connexion de test, voir e2e.ts) : la ligne `users` est lue
 *   directement ; le client Supabase n'est NI créé NI appelé. Si le compte est inconnu ou
 *   désactivé, personne n'est connecté (pas de repli sur une session Supabase).
 * - sinon (cas normal) : session Supabase vérifiée par `resolveCurrentUser`.
 */
export async function resolveSessionContext<C extends { auth: SessionAuthPort }>(deps: {
  e2eUserId: string | null;
  createClient: () => Promise<C>;
  createUnavailableClient: () => C;
  loadUser: LoadAppUser;
}): Promise<SessionContext<C>> {
  if (deps.e2eUserId) {
    const user = await resolveE2eCurrentUser({ userId: deps.e2eUserId, loadUser: deps.loadUser });
    return { supabase: deps.createUnavailableClient(), user, viaE2eHook: true };
  }
  const supabase = await deps.createClient();
  const user = await resolveCurrentUser({ auth: supabase.auth, loadUser: deps.loadUser });
  return { supabase, user, viaE2eHook: false };
}

/** Vrai si l'utilisateur a au moins un facteur TOTP vérifié (appel vérifié au serveur Auth). */
export async function hasVerifiedTotp(auth: Pick<SessionAuthPort, "mfa">): Promise<boolean> {
  const { data, error } = await auth.mfa.listFactors();
  if (error || !data) return false;
  return data.totp.some((f) => f.status === "verified");
}

/** Même contrôle à partir des facteurs renvoyés par `signInWithPassword`. */
export function hasVerifiedTotpIn(factors: ReadonlyArray<{ factor_type: string; status: string }> | undefined): boolean {
  return (factors ?? []).some((f) => f.factor_type === "totp" && f.status === "verified");
}
