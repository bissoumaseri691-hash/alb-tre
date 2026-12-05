/**
 * Parcours d'authentification (logique pure, dépendances injectées, testés avec des faux).
 * Les Server Actions de src/app/(auth) ne font que construire les dépendances, appeler ces
 * fonctions et rediriger.
 *
 * Règles :
 * - messages d'erreur génériques : jamais d'indication sur l'existence d'un compte ;
 * - aucune donnée saisie (email, mot de passe, code) n'est journalisée ;
 * - toute entrée de formulaire est validée par Zod.
 */
import { z } from "zod";
import type { EmailOtpType } from "@supabase/supabase-js";
import {
  AUTH_CALLBACK_PATH,
  DEFAULT_AFTER_LOGIN,
  LOGIN_PATH,
  mfaPath,
  NEW_PASSWORD_PATH,
  NEXT_PARAM,
  sanitizeNextPath,
} from "./paths";
import type {
  EmailLinkAuthPort,
  LoadAppUser,
  LoginAuthPort,
  MfaAuthPort,
  PasswordAuthPort,
} from "./ports";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "./password-policy";
import { hasVerifiedTotpIn } from "./session-core";
import type { AuthErrorLike } from "./types";

// ---------------------------------------------------------------------------
// Messages (français, génériques)
// ---------------------------------------------------------------------------

export const AUTH_MESSAGES = {
  invalidCredentials: "Email ou mot de passe incorrect.",
  missingCredentials: "Saisissez votre email et votre mot de passe.",
  rateLimited: "Trop de tentatives. Patientez quelques minutes avant de réessayer.",
  unavailable: "Le service de connexion est momentanément indisponible. Réessayez dans un instant.",
  invalidCodeFormat: "Saisissez le code à 6 chiffres affiché par votre application.",
  invalidCode: "Code incorrect ou expiré. Saisissez le nouveau code affiché par votre application.",
  totpDisabled:
    "La double authentification par application (TOTP) n'est pas activée dans Supabase (Authentication > Multi-Factor).",
  enrollFailed: "Impossible de préparer l'application d'authentification. Réessayez.",
  invalidEmail: "Saisissez une adresse email valide.",
  resetSent:
    "Si un compte correspond à cette adresse, un email contenant un lien de réinitialisation vient d'être envoyé.",
  passwordTooShort: "Le mot de passe doit contenir au moins 12 caractères.",
  passwordTooLong: "Le mot de passe ne peut pas dépasser 72 caractères.",
  passwordMismatch: "Les deux mots de passe ne sont pas identiques.",
  passwordSame: "Le nouveau mot de passe doit être différent de l'ancien.",
  passwordWeak: "Mot de passe trop faible : mélangez majuscules, minuscules, chiffres et symboles.",
  passwordNeedsMfa: "Validez d'abord votre code de double authentification.",
  passwordReauth: "Pour des raisons de sécurité, reconnectez-vous avant de changer de mot de passe.",
  passwordFailed: "Le mot de passe n'a pas pu être modifié. Réessayez.",
} as const;

export { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH };

export type FlowResult = { ok: true; redirectTo: string } | { ok: false; error: string };

/**
 * Frein applicatif optionnel (voir rate-limit.ts) : appelé après validation de la saisie,
 * avant l'appel à Supabase ; `false` = trop de tentatives.
 */
export type Throttle = () => boolean;

function isRateLimited(error: AuthErrorLike): boolean {
  return error.status === 429 || (error.code?.startsWith("over_") ?? false);
}

function isUnavailable(error: AuthErrorLike): boolean {
  return error.status === undefined || error.status >= 500 || error.code === "request_timeout";
}

/** Erreur de connexion → message générique (aucune énumération de comptes). */
export function loginErrorMessage(error: AuthErrorLike | null): string {
  if (!error) return AUTH_MESSAGES.invalidCredentials;
  if (isRateLimited(error)) return AUTH_MESSAGES.rateLimited;
  if (isUnavailable(error)) return AUTH_MESSAGES.unavailable;
  return AUTH_MESSAGES.invalidCredentials;
}

function mfaErrorMessage(error: AuthErrorLike): string {
  if (isRateLimited(error)) return AUTH_MESSAGES.rateLimited;
  if (error.code === "mfa_totp_enroll_not_enabled" || error.code === "mfa_totp_verify_not_enabled") {
    return AUTH_MESSAGES.totpDisabled;
  }
  if (isUnavailable(error)) return AUTH_MESSAGES.unavailable;
  return AUTH_MESSAGES.invalidCode;
}

const EmailSchema = z.string().trim().toLowerCase().max(320).pipe(z.email());
const CodeSchema = z
  .string()
  .transform((s) => s.replace(/[\s-]/g, ""))
  .pipe(z.string().regex(/^\d{6}$/));

// ---------------------------------------------------------------------------
// Connexion (email + mot de passe)
// ---------------------------------------------------------------------------

const LoginSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1).max(1024),
});

/**
 * Connexion. Après succès :
 * - compte absent de `users` ou désactivé → déconnexion immédiate + message générique ;
 * - propriétaire → double facteur (enrôlement s'il n'a pas encore de TOTP, sinon vérification) ;
 * - toute personne ayant un TOTP vérifié → vérification du code ;
 * - sinon → page demandée (`suivant` validé) ou /pipeline.
 */
export async function performLogin(
  deps: { auth: LoginAuthPort; loadUser: LoadAppUser; throttle?: Throttle },
  raw: { email: unknown; password: unknown; suivant?: unknown },
): Promise<FlowResult> {
  const parsed = LoginSchema.safeParse({ email: raw.email, password: raw.password });
  if (!parsed.success) return { ok: false, error: AUTH_MESSAGES.missingCredentials };
  if (deps.throttle && !deps.throttle()) return { ok: false, error: AUTH_MESSAGES.rateLimited };

  const { data, error } = await deps.auth.signInWithPassword(parsed.data);
  if (error || !data?.user) return { ok: false, error: loginErrorMessage(error) };

  const appUser = await deps.loadUser(data.user.id);
  if (!appUser || !appUser.active) {
    await deps.auth.signOut({ scope: "local" });
    return { ok: false, error: AUTH_MESSAGES.invalidCredentials };
  }

  const suivant = sanitizeNextPath(raw.suivant);
  const totpVerified = hasVerifiedTotpIn(data.user.factors);
  if (appUser.role === "proprietaire" || totpVerified) {
    return { ok: true, redirectTo: mfaPath(totpVerified, suivant) };
  }
  return { ok: true, redirectTo: suivant };
}

// ---------------------------------------------------------------------------
// Double facteur (TOTP)
// ---------------------------------------------------------------------------

/**
 * Convertit le QR code renvoyé par Supabase (SVG, préfixé `data:image/svg+xml;utf-8,` par
 * supabase-js) en URL `data:` correctement encodée pour une balise <img>. Une image SVG
 * chargée via <img> n'exécute aucun script.
 */
export function qrCodeToDataUrl(qrCode: string): string {
  const match = /^data:image\/svg\+xml(;[^,]*)?,/i.exec(qrCode);
  if (match && /;base64/i.test(match[1] ?? "")) return qrCode;
  const svg = match ? qrCode.slice(match[0].length) : qrCode;
  let decoded = svg;
  if (/%[0-9a-f]{2}/i.test(svg) && !svg.includes("<")) {
    try {
      decoded = decodeURIComponent(svg);
    } catch {
      decoded = svg;
    }
  }
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(decoded)}`;
}

export type TotpEnrollmentResult =
  | { kind: "enrolled"; factorId: string; qrCodeDataUrl: string; secret: string }
  | { kind: "redirect"; to: string }
  | { kind: "error"; error: string };

/** Nettoie un émetteur pour l'URI otpauth (pas de « : », longueur bornée). */
function cleanIssuer(issuer: string | null | undefined): string | undefined {
  const value = issuer?.replace(/[:\u0000-\u001F]/g, " ").replace(/\s+/g, " ").trim().slice(0, 64);
  return value ? value : undefined;
}

/**
 * Démarre l'enrôlement TOTP : supprime les facteurs TOTP non vérifiés laissés par une
 * tentative abandonnée, puis crée un nouveau facteur et renvoie QR code + secret.
 * Si un TOTP vérifié existe déjà → vérification (un second facteur exigerait aal2).
 */
export async function startTotpEnrollment(
  deps: MfaAuthPort,
  opts: { issuer?: string | null; now: Date; suivant?: unknown },
): Promise<TotpEnrollmentResult> {
  const factors = await deps.mfa.listFactors();
  if (factors.error || !factors.data) {
    return { kind: "error", error: factors.error ? mfaErrorMessage(factors.error) : AUTH_MESSAGES.enrollFailed };
  }
  if (factors.data.totp.some((f) => f.status === "verified")) {
    return { kind: "redirect", to: mfaPath(true, sanitizeNextPath(opts.suivant)) };
  }
  for (const factor of factors.data.all) {
    if (factor.factor_type === "totp" && factor.status !== "verified") {
      // Échec sans gravité : le nouveau facteur a un nom unique.
      await deps.mfa.unenroll({ factorId: factor.id });
    }
  }

  const enrolled = await deps.mfa.enroll({
    factorType: "totp",
    // Nom unique par utilisateur (contrainte Supabase) ; visible uniquement côté Supabase.
    friendlyName: `Application d'authentification ${opts.now.toISOString()}`,
    issuer: cleanIssuer(opts.issuer),
  });
  if (enrolled.error || !enrolled.data) {
    return {
      kind: "error",
      error: enrolled.error ? mfaErrorMessage(enrolled.error) : AUTH_MESSAGES.enrollFailed,
    };
  }
  return {
    kind: "enrolled",
    factorId: enrolled.data.id,
    qrCodeDataUrl: qrCodeToDataUrl(enrolled.data.totp.qr_code),
    secret: enrolled.data.totp.secret,
  };
}

const ConfirmEnrollmentSchema = z.object({ factorId: z.uuid(), code: CodeSchema });

/** Valide le premier code du facteur fraîchement enrôlé : la session passe en aal2. */
export async function confirmTotpEnrollment(
  deps: MfaAuthPort & { throttle?: Throttle },
  raw: { factorId: unknown; code: unknown; suivant?: unknown },
): Promise<FlowResult> {
  const parsed = ConfirmEnrollmentSchema.safeParse({ factorId: raw.factorId, code: raw.code });
  if (!parsed.success) {
    const codeIssue = parsed.error.issues.some((i) => i.path[0] === "code");
    return { ok: false, error: codeIssue ? AUTH_MESSAGES.invalidCodeFormat : AUTH_MESSAGES.enrollFailed };
  }
  if (deps.throttle && !deps.throttle()) return { ok: false, error: AUTH_MESSAGES.rateLimited };
  const { error } = await deps.mfa.challengeAndVerify(parsed.data);
  if (error) return { ok: false, error: mfaErrorMessage(error) };
  return { ok: true, redirectTo: sanitizeNextPath(raw.suivant) };
}

/** Vérifie le code TOTP d'un facteur déjà configuré : la session passe en aal2. */
export async function verifyTotpCode(
  deps: MfaAuthPort & { throttle?: Throttle },
  raw: { code: unknown; suivant?: unknown },
): Promise<FlowResult> {
  const suivant = sanitizeNextPath(raw.suivant);
  const code = CodeSchema.safeParse(raw.code);
  if (!code.success) return { ok: false, error: AUTH_MESSAGES.invalidCodeFormat };
  if (deps.throttle && !deps.throttle()) return { ok: false, error: AUTH_MESSAGES.rateLimited };

  const factors = await deps.mfa.listFactors();
  if (factors.error || !factors.data) {
    if (factors.error?.status === 401 || factors.error?.status === 403) {
      return { ok: true, redirectTo: LOGIN_PATH };
    }
    return { ok: false, error: factors.error ? mfaErrorMessage(factors.error) : AUTH_MESSAGES.unavailable };
  }
  const factor = factors.data.totp.find((f) => f.status === "verified");
  if (!factor) return { ok: true, redirectTo: mfaPath(false, suivant) };

  const { error } = await deps.mfa.challengeAndVerify({ factorId: factor.id, code: code.data });
  if (error) return { ok: false, error: mfaErrorMessage(error) };
  return { ok: true, redirectTo: suivant };
}

// ---------------------------------------------------------------------------
// Mot de passe oublié / nouveau mot de passe
// ---------------------------------------------------------------------------

/** Lien de retour des emails Supabase (réinitialisation, invitation). */
export function emailCallbackUrl(appUrl: string, suivant: string = NEW_PASSWORD_PATH): string {
  const url = new URL(AUTH_CALLBACK_PATH, appUrl);
  url.searchParams.set(NEXT_PARAM, sanitizeNextPath(suivant));
  return url.toString();
}

export type PasswordResetResult = { ok: true; message: string } | { ok: false; error: string };

/**
 * Demande de réinitialisation. Réponse identique que le compte existe ou non ;
 * seules la limite de débit et l'indisponibilité sont signalées.
 */
export async function requestPasswordReset(
  deps: { auth: PasswordAuthPort; appUrl: string; throttle?: Throttle },
  raw: { email: unknown },
): Promise<PasswordResetResult> {
  const email = EmailSchema.safeParse(raw.email);
  if (!email.success) return { ok: false, error: AUTH_MESSAGES.invalidEmail };
  if (deps.throttle && !deps.throttle()) return { ok: false, error: AUTH_MESSAGES.rateLimited };
  const { error } = await deps.auth.resetPasswordForEmail(email.data, {
    redirectTo: emailCallbackUrl(deps.appUrl),
  });
  if (error && isRateLimited(error)) return { ok: false, error: AUTH_MESSAGES.rateLimited };
  if (error && isUnavailable(error)) return { ok: false, error: AUTH_MESSAGES.unavailable };
  return { ok: true, message: AUTH_MESSAGES.resetSent };
}

const NewPasswordSchema = z
  .object({
    password: z
      .string()
      .min(PASSWORD_MIN_LENGTH, AUTH_MESSAGES.passwordTooShort)
      .max(PASSWORD_MAX_LENGTH, AUTH_MESSAGES.passwordTooLong),
    confirmation: z.string(),
  })
  .refine((v) => v.password === v.confirmation, { message: AUTH_MESSAGES.passwordMismatch, path: ["confirmation"] });

/** Enregistre un nouveau mot de passe pour l'utilisateur connecté. */
export async function updatePassword(
  deps: { auth: PasswordAuthPort },
  raw: { password: unknown; confirmation: unknown },
): Promise<FlowResult> {
  const parsed = NewPasswordSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? AUTH_MESSAGES.passwordFailed };
  }
  const { error } = await deps.auth.updateUser({ password: parsed.data.password });
  if (!error) return { ok: true, redirectTo: DEFAULT_AFTER_LOGIN };
  switch (error.code) {
    case "same_password":
      return { ok: false, error: AUTH_MESSAGES.passwordSame };
    case "weak_password":
      return { ok: false, error: AUTH_MESSAGES.passwordWeak };
    case "insufficient_aal":
      return { ok: true, redirectTo: mfaPath(true, NEW_PASSWORD_PATH) };
    case "reauthentication_needed":
    case "reauthentication_not_valid":
      return { ok: false, error: AUTH_MESSAGES.passwordReauth };
    default:
      if (isRateLimited(error)) return { ok: false, error: AUTH_MESSAGES.rateLimited };
      return { ok: false, error: AUTH_MESSAGES.passwordFailed };
  }
}

// ---------------------------------------------------------------------------
// Liens reçus par email (/auth/callback)
// ---------------------------------------------------------------------------

const EMAIL_OTP_TYPES = ["signup", "invite", "magiclink", "recovery", "email_change", "email"] as const;

const EmailLinkSchema = z.union([
  z.object({ token_hash: z.string().min(1).max(2048), type: z.enum(EMAIL_OTP_TYPES) }),
  z.object({ code: z.string().min(1).max(2048) }),
]);

/** Échec d'un lien : retour à la connexion avec un message « lien invalide ou expiré ». */
export const INVALID_LINK_REDIRECT = `${LOGIN_PATH}?erreur=lien`;

/**
 * Ouvre une session à partir d'un lien d'email Supabase :
 * - `token_hash` + `type` (modèle d'email recommandé pour le rendu serveur) → verifyOtp ;
 * - `code` (flux PKCE, même navigateur) → exchangeCodeForSession.
 * Renvoie le chemin de redirection (toujours relatif).
 */
export async function completeEmailLink(deps: { auth: EmailLinkAuthPort }, params: URLSearchParams): Promise<string> {
  const parsed = EmailLinkSchema.safeParse({
    ...(params.has("token_hash") ? { token_hash: params.get("token_hash"), type: params.get("type") } : {}),
    ...(params.has("code") && !params.has("token_hash") ? { code: params.get("code") } : {}),
  });
  if (!parsed.success) return INVALID_LINK_REDIRECT;

  const isPasswordSetup = "type" in parsed.data && (parsed.data.type === "recovery" || parsed.data.type === "invite");
  const fallback = isPasswordSetup ? NEW_PASSWORD_PATH : DEFAULT_AFTER_LOGIN;
  const suivant = sanitizeNextPath(params.get(NEXT_PARAM), fallback);

  const { error } =
    "token_hash" in parsed.data
      ? await deps.auth.verifyOtp({ token_hash: parsed.data.token_hash, type: parsed.data.type as EmailOtpType })
      : await deps.auth.exchangeCodeForSession(parsed.data.code);
  if (error) return INVALID_LINK_REDIRECT;
  return suivant;
}
