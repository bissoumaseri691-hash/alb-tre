/**
 * Interfaces minimales de Supabase Auth utilisées par la logique d'authentification.
 * Le vrai client (`supabase.auth`) les satisfait structurellement ; les tests passent des
 * faux objets. Aucune logique ne dépend directement de `@supabase/supabase-js`.
 */
import type { EmailOtpType } from "@supabase/supabase-js";
import type { User } from "@/db/schema";
import type { AuthErrorLike } from "./types";

type Res<T> = Promise<{ data: T | null; error: AuthErrorLike | null }>;
type ErrOnly = Promise<{ error: AuthErrorLike | null }>;

export type FactorSummary = { id: string; factor_type: string; status: string };

export interface MfaPort {
  getAuthenticatorAssuranceLevel(): Res<{ currentLevel: string | null; nextLevel: string | null }>;
  /** `totp` ne contient que les facteurs vérifiés ; `all` contient aussi les non vérifiés. */
  listFactors(): Res<{ all: FactorSummary[]; totp: Array<{ id: string; status: string }> }>;
  enroll(params: { factorType: "totp"; friendlyName?: string; issuer?: string }): Res<{
    id: string;
    totp: { qr_code: string; secret: string; uri: string };
  }>;
  challengeAndVerify(params: { factorId: string; code: string }): Res<unknown>;
  unenroll(params: { factorId: string }): Res<unknown>;
}

/** Ce que la session serveur utilise (vérification du jeton + niveau d'assurance). */
export interface SessionAuthPort {
  getClaims(): Res<{ claims: unknown }>;
  mfa: Pick<MfaPort, "getAuthenticatorAssuranceLevel" | "listFactors">;
}

export interface LoginAuthPort {
  signInWithPassword(credentials: { email: string; password: string }): Res<{
    user: { id: string; factors?: Array<{ factor_type: string; status: string }> } | null;
  }>;
  signOut(options?: { scope?: "global" | "local" | "others" }): ErrOnly;
}

export interface MfaAuthPort {
  mfa: MfaPort;
}

export interface PasswordAuthPort {
  resetPasswordForEmail(email: string, options: { redirectTo: string }): ErrOnly;
  updateUser(attributes: { password: string }): ErrOnly;
}

export interface EmailLinkAuthPort {
  verifyOtp(params: { token_hash: string; type: EmailOtpType }): ErrOnly;
  exchangeCodeForSession(code: string): ErrOnly;
}

/** API d'administration (clé secrète) utilisée par le script de création de comptes. */
export interface AdminAuthPort {
  createUser(attributes: {
    email: string;
    password?: string;
    email_confirm?: boolean;
    user_metadata?: Record<string, unknown>;
  }): Promise<{ data: { user: { id: string } | null } | null; error: AuthErrorLike | null }>;
  inviteUserByEmail(
    email: string,
    options?: { data?: object; redirectTo?: string },
  ): Promise<{ data: { user: { id: string } | null } | null; error: AuthErrorLike | null }>;
  listUsers(params?: { page?: number; perPage?: number }): Promise<{
    data: { users: Array<{ id: string; email?: string }> };
    error: AuthErrorLike | null;
  }>;
  updateUserById(
    uid: string,
    attributes: { password?: string; email_confirm?: boolean },
  ): Promise<{ data: unknown; error: AuthErrorLike | null }>;
  mfa: {
    listFactors(params: { userId: string }): Res<{ factors: Array<{ id: string }> }>;
    deleteFactor(params: { id: string; userId: string }): Res<unknown>;
  };
}

/** Lecture de la ligne `users` (injectée : base réelle ou base de test). */
export type LoadAppUser = (id: string) => Promise<User | null>;
