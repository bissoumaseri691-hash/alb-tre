/**
 * Décision d'accès au tableau de bord (pure, testée). Utilisée par `requireUser()` et
 * `requireOwner()` ; le propriétaire n'atteint JAMAIS le tableau de bord sans aal2.
 */
import { loginPath, OWNER_ONLY_FALLBACK } from "./paths";
import type { CurrentUser } from "./types";

export type AccessDecision<U> =
  | { kind: "allow"; user: U }
  /** Session absente ou invalide : retour à la connexion. */
  | { kind: "login"; to: string }
  /** Double facteur requis : la page exacte (enrôler / vérifier) dépend des facteurs existants. */
  | { kind: "mfa" }
  /** Rôle insuffisant (employé sur une page réservée au propriétaire). */
  | { kind: "forbidden"; to: string };

/** Le double facteur est obligatoire pour le propriétaire. */
export function requiresMfa(user: Pick<CurrentUser, "role" | "aal">): boolean {
  return user.role === "proprietaire" && user.aal !== "aal2";
}

export function evaluateAccess<U extends Pick<CurrentUser, "role" | "aal">>(
  user: U | null,
  opts: { ownerOnly?: boolean; suivant?: string | null } = {},
): AccessDecision<U> {
  if (!user) return { kind: "login", to: loginPath(opts.suivant) };
  // Le double facteur passe avant le contrôle de rôle : un propriétaire en aal1 n'est pas
  // encore un propriétaire pour l'application.
  if (requiresMfa(user)) return { kind: "mfa" };
  if (opts.ownerOnly && user.role !== "proprietaire") return { kind: "forbidden", to: OWNER_ONLY_FALLBACK };
  return { kind: "allow", user };
}
