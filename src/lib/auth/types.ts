import type { UserRole } from "@/lib/domain";

/** Niveau d'assurance de la session Supabase (aal2 = double facteur validé). */
export type AssuranceLevel = "aal1" | "aal2";

/**
 * Utilisateur connecté, vérifié côté serveur :
 * - jeton Supabase vérifié (getClaims : signature contrôlée, pas seulement le cookie) ;
 * - ligne `users` existante et active ;
 * - niveau d'assurance de la session.
 */
export type CurrentUser = {
  id: string;
  email: string;
  role: UserRole;
  fullName: string | null;
  aal: AssuranceLevel;
};

/**
 * Erreur Supabase Auth réduite à ce dont on a besoin (compatible avec `AuthError`).
 * On ne journalise jamais le message brut : il peut contenir l'email saisi.
 */
export type AuthErrorLike = {
  message: string;
  status?: number;
  code?: string;
};
