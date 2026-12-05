/**
 * Module d'authentification (côté serveur).
 *
 * - Politique pure (utilisable aussi dans un composant client via "@/lib/auth/roles") :
 *   `can`, `canAccessLead`, `canEditLead`, `Permission`.
 * - Barrière serveur : `requireUser()`, `requireOwner()`, `getCurrentUser()`.
 * - Clients Supabase : serveur (cookies HttpOnly), administration (clé secrète), navigateur
 *   (SANS session, voir browser.ts ; importer "@/lib/auth/browser" depuis un composant client :
 *   ce fichier est serveur).
 * - Connexion de test, STRICTEMENT hors production (tests de bout en bout, démonstration
 *   locale) : `resolveE2eUserId`, `getE2eUserId` — voir e2e.ts.
 */
import "server-only";

export type { AssuranceLevel, CurrentUser } from "./types";
export { PERMISSIONS, ROLE_PERMISSIONS, can, canAccessLead, canEditLead, type Permission } from "./roles";
export {
  DEFAULT_AFTER_LOGIN,
  LOGIN_PATH,
  LOGOUT_PATH,
  MFA_ENROLL_PATH,
  MFA_VERIFY_PATH,
  NEXT_PARAM,
  OWNER_ONLY_FALLBACK,
  isPublicPath,
  loginPath,
  mfaPath,
  sanitizeNextPath,
} from "./paths";
export { evaluateAccess, requiresMfa, type AccessDecision } from "./access";
export {
  getCurrentUser,
  requireUser,
  requireOwner,
  getMfaPageState,
  getAuthContext,
  type RequireOptions,
} from "./session";
export { createSupabaseServerClient, type SupabaseServerClient } from "./supabase-server";
export { createSupabaseAdminClient } from "./admin";
export { createSupabaseBrowserClient } from "./browser";
export { getSupabasePublicConfig, type SupabasePublicConfig } from "./config";
export {
  buildAuthCookieOptions,
  getAuthCookieOptions,
  hardenAuthCookieOptions,
  shouldUseSecureCookies,
  type AuthCookieEnv,
  type AuthCookieOptions,
} from "./cookie-options";
export { getE2eUserId, resolveE2eUserId, type E2eGuardInput } from "./e2e";
export { findAppUserById, findAppUserByEmail, upsertAppUser, AppUserConflictError } from "./users";
