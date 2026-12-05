import { describe, expect, it } from "vitest";
import type { User } from "@/db/schema";
import {
  AUTH_MESSAGES,
  INVALID_LINK_REDIRECT,
  completeEmailLink,
  confirmTotpEnrollment,
  loginErrorMessage,
  performLogin,
  qrCodeToDataUrl,
  requestPasswordReset,
  startTotpEnrollment,
  updatePassword,
  verifyTotpCode,
} from "./flows";
import type { EmailLinkAuthPort, LoginAuthPort, PasswordAuthPort } from "./ports";
import { authError, createFakeMfa } from "./testing";
import type { AuthErrorLike } from "./types";

const OWNER_ID = "7c0e1d2f-1111-4111-8111-111111111111";
const EMPLOYEE_ID = "7c0e1d2f-2222-4222-8222-222222222222";

function appUser(id: string, role: User["role"], active = true): User {
  return {
    id,
    email: `${role}@exemple.fr`,
    fullName: null,
    role,
    phone: null,
    telegramChatId: null,
    active,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

type SignInBehaviour =
  | { error: AuthErrorLike }
  | { userId: string; factors?: Array<{ factor_type: string; status: string }> };

function fakeLogin(behaviour: SignInBehaviour) {
  const calls = { signIn: [] as Array<{ email: string; password: string }>, signOut: [] as unknown[] };
  const auth: LoginAuthPort = {
    async signInWithPassword(c) {
      calls.signIn.push(c);
      if ("error" in behaviour) return { data: { user: null }, error: behaviour.error };
      return { data: { user: { id: behaviour.userId, factors: behaviour.factors } }, error: null };
    },
    async signOut(o) {
      calls.signOut.push(o);
      return { error: null };
    },
  };
  return { auth, calls };
}

const rows: Record<string, User> = {
  [OWNER_ID]: appUser(OWNER_ID, "proprietaire"),
  [EMPLOYEE_ID]: appUser(EMPLOYEE_ID, "employe"),
};
const loadUser = async (id: string) => rows[id] ?? null;

describe("performLogin", () => {
  it("refuse une saisie incomplète sans appeler Supabase", async () => {
    const { auth, calls } = fakeLogin({ userId: OWNER_ID });
    for (const raw of [
      { email: "", password: "x" },
      { email: "dirigeant@exemple.fr", password: "" },
      { email: "pas-un-email", password: "x" },
      { email: null, password: null },
      { email: new Blob(["x"]), password: "x" },
    ]) {
      expect(await performLogin({ auth, loadUser }, raw)).toEqual({ ok: false, error: AUTH_MESSAGES.missingCredentials });
    }
    expect(calls.signIn).toHaveLength(0);
  });

  it("normalise l'email avant l'envoi", async () => {
    const { auth, calls } = fakeLogin({ userId: EMPLOYEE_ID });
    await performLogin({ auth, loadUser }, { email: "  Employe@Exemple.FR ", password: "secret" });
    expect(calls.signIn[0]).toEqual({ email: "employe@exemple.fr", password: "secret" });
  });

  it("même message générique pour un mauvais mot de passe, un compte inconnu ou non confirmé", async () => {
    for (const err of [
      authError(400, "invalid_credentials"),
      authError(400, "email_not_confirmed"),
      authError(400, "user_not_found"),
      authError(403, "user_banned"),
    ]) {
      const { auth } = fakeLogin({ error: err });
      expect(await performLogin({ auth, loadUser }, { email: "x@exemple.fr", password: "y" })).toEqual({
        ok: false,
        error: AUTH_MESSAGES.invalidCredentials,
      });
    }
  });

  it("signale la limite de tentatives et l'indisponibilité", async () => {
    expect(loginErrorMessage(authError(429, "over_request_rate_limit"))).toBe(AUTH_MESSAGES.rateLimited);
    expect(loginErrorMessage(authError(400, "over_request_rate_limit"))).toBe(AUTH_MESSAGES.rateLimited);
    expect(loginErrorMessage(authError(undefined))).toBe(AUTH_MESSAGES.unavailable);
    expect(loginErrorMessage(authError(503))).toBe(AUTH_MESSAGES.unavailable);
    expect(loginErrorMessage(null)).toBe(AUTH_MESSAGES.invalidCredentials);
  });

  it("compte Auth sans ligne users ou désactivé : déconnexion immédiate et message générique", async () => {
    const unknown = fakeLogin({ userId: "7c0e1d2f-9999-4999-8999-999999999999" });
    expect(await performLogin({ auth: unknown.auth, loadUser }, { email: "x@exemple.fr", password: "y" })).toEqual({
      ok: false,
      error: AUTH_MESSAGES.invalidCredentials,
    });
    expect(unknown.calls.signOut).toEqual([{ scope: "local" }]);

    const inactiveId = "7c0e1d2f-3333-4333-8333-333333333333";
    const inactive = fakeLogin({ userId: inactiveId });
    const res = await performLogin(
      { auth: inactive.auth, loadUser: async () => appUser(inactiveId, "employe", false) },
      { email: "x@exemple.fr", password: "y" },
    );
    expect(res).toEqual({ ok: false, error: AUTH_MESSAGES.invalidCredentials });
    expect(inactive.calls.signOut).toHaveLength(1);
  });

  it("propriétaire sans TOTP : enrôlement obligatoire, retour conservé", async () => {
    const { auth } = fakeLogin({ userId: OWNER_ID, factors: [] });
    expect(await performLogin({ auth, loadUser }, { email: "d@exemple.fr", password: "y", suivant: "/reglages" })).toEqual({
      ok: true,
      redirectTo: "/mfa/enroler?suivant=%2Freglages",
    });
  });

  it("propriétaire avec un TOTP non vérifié seulement : enrôlement", async () => {
    const { auth } = fakeLogin({ userId: OWNER_ID, factors: [{ factor_type: "totp", status: "unverified" }] });
    expect(await performLogin({ auth, loadUser }, { email: "d@exemple.fr", password: "y" })).toEqual({
      ok: true,
      redirectTo: "/mfa/enroler",
    });
  });

  it("propriétaire avec TOTP vérifié : vérification du code", async () => {
    const { auth } = fakeLogin({ userId: OWNER_ID, factors: [{ factor_type: "totp", status: "verified" }] });
    expect(await performLogin({ auth, loadUser }, { email: "d@exemple.fr", password: "y", suivant: "/leads/1" })).toEqual({
      ok: true,
      redirectTo: "/mfa/verifier?suivant=%2Fleads%2F1",
    });
  });

  it("employé : page demandée (validée) ou /pipeline", async () => {
    const { auth } = fakeLogin({ userId: EMPLOYEE_ID });
    expect(await performLogin({ auth, loadUser }, { email: "e@exemple.fr", password: "y", suivant: "/leads/2" })).toEqual({
      ok: true,
      redirectTo: "/leads/2",
    });
    expect(
      await performLogin({ auth, loadUser }, { email: "e@exemple.fr", password: "y", suivant: "https://evil.example" }),
    ).toEqual({ ok: true, redirectTo: "/pipeline" });
  });

  it("frein applicatif : refus avant tout appel à Supabase", async () => {
    const { auth, calls } = fakeLogin({ userId: EMPLOYEE_ID });
    let allowed = 0;
    const throttle = () => allowed++ < 1;
    expect((await performLogin({ auth, loadUser, throttle }, { email: "e@exemple.fr", password: "y" })).ok).toBe(true);
    expect(await performLogin({ auth, loadUser, throttle }, { email: "e@exemple.fr", password: "y" })).toEqual({
      ok: false,
      error: AUTH_MESSAGES.rateLimited,
    });
    expect(calls.signIn).toHaveLength(1);
    // Une saisie invalide ne consomme pas de tentative.
    expect(await performLogin({ auth, loadUser, throttle: () => false }, { email: "", password: "" })).toEqual({
      ok: false,
      error: AUTH_MESSAGES.missingCredentials,
    });
  });

  it("employé ayant activé un TOTP : vérification du code", async () => {
    const { auth } = fakeLogin({ userId: EMPLOYEE_ID, factors: [{ factor_type: "totp", status: "verified" }] });
    expect(await performLogin({ auth, loadUser }, { email: "e@exemple.fr", password: "y" })).toEqual({
      ok: true,
      redirectTo: "/mfa/verifier",
    });
  });
});

describe("qrCodeToDataUrl", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0" fill="#000"/></svg>';

  it("encode le SVG préfixé par supabase-js", () => {
    const url = qrCodeToDataUrl(`data:image/svg+xml;utf-8,${svg}`);
    expect(url.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    const payload = url.slice("data:image/svg+xml;charset=utf-8,".length);
    expect(payload).not.toMatch(/[<>#"\s]/);
    expect(decodeURIComponent(payload)).toBe(svg);
  });

  it("accepte un SVG brut et ne ré-encode pas une valeur déjà encodée", () => {
    expect(decodeURIComponent(qrCodeToDataUrl(svg).split(",")[1])).toBe(svg);
    const encoded = `data:image/svg+xml;utf-8,${encodeURIComponent(svg)}`;
    expect(decodeURIComponent(qrCodeToDataUrl(encoded).split(",")[1])).toBe(svg);
  });

  it("laisse passer une image base64", () => {
    const b64 = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
    expect(qrCodeToDataUrl(b64)).toBe(b64);
  });
});

describe("startTotpEnrollment", () => {
  const now = new Date("2026-11-09T10:00:00.000Z");

  it("supprime les facteurs TOTP non vérifiés puis enrôle avec l'émetteur nettoyé", async () => {
    const { mfa, calls } = createFakeMfa({
      factors: [
        { id: "old-1", factor_type: "totp", status: "unverified" },
        { id: "phone-1", factor_type: "phone", status: "unverified" },
      ],
    });
    const res = await startTotpEnrollment({ mfa }, { issuer: " Nettoyage : Melun ", now });
    expect(calls.unenroll).toEqual([{ factorId: "old-1" }]);
    expect(calls.enroll).toEqual([
      {
        factorType: "totp",
        friendlyName: "Application d'authentification 2026-11-09T10:00:00.000Z",
        issuer: "Nettoyage Melun",
      },
    ]);
    expect(res).toMatchObject({ kind: "enrolled", factorId: "9b2f4c1e-5a6d-4e7f-8a9b-0c1d2e3f4a5b", secret: "JBSWY3DPEHPK3PXP" });
    if (res.kind === "enrolled") expect(res.qrCodeDataUrl.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
  });

  it("sans nom de société : émetteur par défaut de Supabase", async () => {
    const { mfa, calls } = createFakeMfa();
    await startTotpEnrollment({ mfa }, { issuer: null, now });
    expect(calls.enroll[0].issuer).toBeUndefined();
  });

  it("TOTP déjà vérifié : renvoie vers la vérification sans rien créer", async () => {
    const { mfa, calls } = createFakeMfa({ factors: [{ id: "f1", factor_type: "totp", status: "verified" }] });
    expect(await startTotpEnrollment({ mfa }, { now, suivant: "/reglages" })).toEqual({
      kind: "redirect",
      to: "/mfa/verifier?suivant=%2Freglages",
    });
    expect(calls.enroll).toHaveLength(0);
  });

  it("erreurs : lecture des facteurs, TOTP désactivé dans Supabase", async () => {
    const failingList = createFakeMfa({ listFactorsError: authError(500) });
    expect(await startTotpEnrollment({ mfa: failingList.mfa }, { now })).toEqual({
      kind: "error",
      error: AUTH_MESSAGES.unavailable,
    });
    const disabled = createFakeMfa({ enrollResult: { data: null, error: authError(422, "mfa_totp_enroll_not_enabled") } });
    expect(await startTotpEnrollment({ mfa: disabled.mfa }, { now })).toEqual({
      kind: "error",
      error: AUTH_MESSAGES.totpDisabled,
    });
  });
});

describe("confirmTotpEnrollment", () => {
  const factorId = "9b2f4c1e-5a6d-4e7f-8a9b-0c1d2e3f4a5b";

  it("valide le format du code et de l'identifiant", async () => {
    const { mfa, calls } = createFakeMfa();
    for (const code of ["12345", "1234567", "abcdef", "", null]) {
      expect(await confirmTotpEnrollment({ mfa }, { factorId, code })).toEqual({
        ok: false,
        error: AUTH_MESSAGES.invalidCodeFormat,
      });
    }
    expect(await confirmTotpEnrollment({ mfa }, { factorId: "pas-un-uuid", code: "123456" })).toEqual({
      ok: false,
      error: AUTH_MESSAGES.enrollFailed,
    });
    expect(calls.challengeAndVerify).toHaveLength(0);
  });

  it("code accepté (espaces tolérés) : retour à la page demandée", async () => {
    const { mfa, calls } = createFakeMfa();
    expect(await confirmTotpEnrollment({ mfa }, { factorId, code: "123 456", suivant: "/a-valider" })).toEqual({
      ok: true,
      redirectTo: "/a-valider",
    });
    expect(calls.challengeAndVerify).toEqual([{ factorId, code: "123456" }]);
  });

  it("code refusé ou expiré", async () => {
    const { mfa } = createFakeMfa({ verifyError: authError(422, "mfa_verification_failed") });
    expect(await confirmTotpEnrollment({ mfa }, { factorId, code: "000000" })).toEqual({
      ok: false,
      error: AUTH_MESSAGES.invalidCode,
    });
  });
});

describe("verifyTotpCode", () => {
  const verified = [{ id: "factor-ok", factor_type: "totp", status: "verified" }];

  it("vérifie avec le facteur TOTP vérifié et renvoie vers la page demandée", async () => {
    const { mfa, calls } = createFakeMfa({ factors: verified });
    expect(await verifyTotpCode({ mfa }, { code: "654321", suivant: "/leads/9" })).toEqual({
      ok: true,
      redirectTo: "/leads/9",
    });
    expect(calls.challengeAndVerify).toEqual([{ factorId: "factor-ok", code: "654321" }]);
  });

  it("format invalide : aucun appel", async () => {
    const { mfa, calls } = createFakeMfa({ factors: verified });
    expect(await verifyTotpCode({ mfa }, { code: "12a456" })).toEqual({ ok: false, error: AUTH_MESSAGES.invalidCodeFormat });
    expect(calls.listFactors).toBe(0);
  });

  it("aucun TOTP vérifié : enrôlement", async () => {
    const { mfa } = createFakeMfa({ factors: [{ id: "x", factor_type: "totp", status: "unverified" }] });
    expect(await verifyTotpCode({ mfa }, { code: "123456", suivant: "/reglages" })).toEqual({
      ok: true,
      redirectTo: "/mfa/enroler?suivant=%2Freglages",
    });
  });

  it("session expirée : connexion", async () => {
    const { mfa } = createFakeMfa({ listFactorsError: authError(401, "session_not_found") });
    expect(await verifyTotpCode({ mfa }, { code: "123456" })).toEqual({ ok: true, redirectTo: "/connexion" });
  });

  it("frein applicatif sur la saisie du code (vérification et enrôlement)", async () => {
    const { mfa, calls } = createFakeMfa({ factors: verified });
    expect(await verifyTotpCode({ mfa, throttle: () => false }, { code: "123456" })).toEqual({
      ok: false,
      error: AUTH_MESSAGES.rateLimited,
    });
    expect(
      await confirmTotpEnrollment(
        { mfa, throttle: () => false },
        { factorId: "9b2f4c1e-5a6d-4e7f-8a9b-0c1d2e3f4a5b", code: "123456" },
      ),
    ).toEqual({ ok: false, error: AUTH_MESSAGES.rateLimited });
    expect(calls.challengeAndVerify).toHaveLength(0);
  });

  it("code faux, trop de tentatives", async () => {
    const wrong = createFakeMfa({ factors: verified, verifyError: authError(422, "mfa_verification_failed") });
    expect(await verifyTotpCode({ mfa: wrong.mfa }, { code: "123456" })).toEqual({ ok: false, error: AUTH_MESSAGES.invalidCode });
    const limited = createFakeMfa({ factors: verified, verifyError: authError(429, "over_request_rate_limit") });
    expect(await verifyTotpCode({ mfa: limited.mfa }, { code: "123456" })).toEqual({
      ok: false,
      error: AUTH_MESSAGES.rateLimited,
    });
  });
});

function fakePassword(resetError: AuthErrorLike | null = null, updateError: AuthErrorLike | null = null) {
  const calls = { reset: [] as Array<{ email: string; redirectTo: string }>, update: [] as Array<{ password: string }> };
  const auth: PasswordAuthPort = {
    async resetPasswordForEmail(email, options) {
      calls.reset.push({ email, redirectTo: options.redirectTo });
      return { error: resetError };
    },
    async updateUser(attributes) {
      calls.update.push(attributes);
      return { error: updateError };
    },
  };
  return { auth, calls };
}

describe("requestPasswordReset", () => {
  const appUrl = "https://app.exemple.fr";

  it("email invalide : erreur, aucun envoi", async () => {
    const { auth, calls } = fakePassword();
    expect(await requestPasswordReset({ auth, appUrl }, { email: "nope" })).toEqual({
      ok: false,
      error: AUTH_MESSAGES.invalidEmail,
    });
    expect(calls.reset).toHaveLength(0);
  });

  it("envoie le lien de retour vers /auth/callback puis le choix du mot de passe", async () => {
    const { auth, calls } = fakePassword();
    expect(await requestPasswordReset({ auth, appUrl }, { email: " Dirigeant@Exemple.fr" })).toEqual({
      ok: true,
      message: AUTH_MESSAGES.resetSent,
    });
    expect(calls.reset).toEqual([
      {
        email: "dirigeant@exemple.fr",
        redirectTo: "https://app.exemple.fr/auth/callback?suivant=%2Fmot-de-passe%2Fnouveau",
      },
    ]);
  });

  it("réponse identique si Supabase renvoie une erreur métier (pas d'énumération)", async () => {
    const { auth } = fakePassword(authError(400, "user_not_found"));
    expect(await requestPasswordReset({ auth, appUrl }, { email: "inconnu@exemple.fr" })).toEqual({
      ok: true,
      message: AUTH_MESSAGES.resetSent,
    });
  });

  it("frein applicatif : aucun email envoyé", async () => {
    const { auth, calls } = fakePassword();
    expect(await requestPasswordReset({ auth, appUrl, throttle: () => false }, { email: "a@exemple.fr" })).toEqual({
      ok: false,
      error: AUTH_MESSAGES.rateLimited,
    });
    expect(calls.reset).toHaveLength(0);
  });

  it("limite d'envoi et indisponibilité signalées", async () => {
    expect(
      await requestPasswordReset({ auth: fakePassword(authError(429, "over_email_send_rate_limit")).auth, appUrl }, {
        email: "a@exemple.fr",
      }),
    ).toEqual({ ok: false, error: AUTH_MESSAGES.rateLimited });
    expect(await requestPasswordReset({ auth: fakePassword(authError(500)).auth, appUrl }, { email: "a@exemple.fr" })).toEqual({
      ok: false,
      error: AUTH_MESSAGES.unavailable,
    });
  });
});

describe("updatePassword", () => {
  const good = "une phrase de passe solide";

  it("valide longueur et confirmation", async () => {
    const { auth, calls } = fakePassword();
    expect(await updatePassword({ auth }, { password: "court", confirmation: "court" })).toEqual({
      ok: false,
      error: AUTH_MESSAGES.passwordTooShort,
    });
    expect(await updatePassword({ auth }, { password: "x".repeat(73), confirmation: "x".repeat(73) })).toEqual({
      ok: false,
      error: AUTH_MESSAGES.passwordTooLong,
    });
    expect(await updatePassword({ auth }, { password: good, confirmation: `${good}!` })).toEqual({
      ok: false,
      error: AUTH_MESSAGES.passwordMismatch,
    });
    expect(calls.update).toHaveLength(0);
  });

  it("enregistre le mot de passe puis renvoie au tableau de bord", async () => {
    const { auth, calls } = fakePassword();
    expect(await updatePassword({ auth }, { password: good, confirmation: good })).toEqual({ ok: true, redirectTo: "/pipeline" });
    expect(calls.update).toEqual([{ password: good }]);
  });

  it("traduit les refus de Supabase", async () => {
    const cases: Array<[AuthErrorLike, unknown]> = [
      [authError(422, "same_password"), { ok: false, error: AUTH_MESSAGES.passwordSame }],
      [authError(422, "weak_password"), { ok: false, error: AUTH_MESSAGES.passwordWeak }],
      [authError(401, "insufficient_aal"), { ok: true, redirectTo: "/mfa/verifier?suivant=%2Fmot-de-passe%2Fnouveau" }],
      [authError(400, "reauthentication_needed"), { ok: false, error: AUTH_MESSAGES.passwordReauth }],
      [authError(429, "over_request_rate_limit"), { ok: false, error: AUTH_MESSAGES.rateLimited }],
      [authError(500), { ok: false, error: AUTH_MESSAGES.passwordFailed }],
    ];
    for (const [err, expected] of cases) {
      expect(await updatePassword({ auth: fakePassword(null, err).auth }, { password: good, confirmation: good })).toEqual(
        expected,
      );
    }
  });
});

describe("completeEmailLink (/auth/callback)", () => {
  function fakeLink(error: AuthErrorLike | null = null) {
    const calls = { verifyOtp: [] as unknown[], exchange: [] as string[] };
    const auth: EmailLinkAuthPort = {
      async verifyOtp(p) {
        calls.verifyOtp.push(p);
        return { error };
      },
      async exchangeCodeForSession(code) {
        calls.exchange.push(code);
        return { error };
      },
    };
    return { auth, calls };
  }

  it("lien de réinitialisation (token_hash) : choix du mot de passe", async () => {
    const { auth, calls } = fakeLink();
    const target = await completeEmailLink({ auth }, new URLSearchParams("token_hash=abc&type=recovery"));
    expect(target).toBe("/mot-de-passe/nouveau");
    expect(calls.verifyOtp).toEqual([{ token_hash: "abc", type: "recovery" }]);
  });

  it("invitation : choix du mot de passe ; suivant validé", async () => {
    const { auth } = fakeLink();
    expect(
      await completeEmailLink({ auth }, new URLSearchParams("token_hash=abc&type=invite&suivant=%2Fmot-de-passe%2Fnouveau")),
    ).toBe("/mot-de-passe/nouveau");
    expect(
      await completeEmailLink({ auth }, new URLSearchParams("token_hash=abc&type=invite&suivant=%2F%2Fevil.example")),
    ).toBe("/mot-de-passe/nouveau");
  });

  it("code PKCE : échange et /pipeline par défaut", async () => {
    const { auth, calls } = fakeLink();
    expect(await completeEmailLink({ auth }, new URLSearchParams("code=xyz"))).toBe("/pipeline");
    expect(calls.exchange).toEqual(["xyz"]);
    expect(await completeEmailLink({ auth }, new URLSearchParams("code=xyz&suivant=%2Fmot-de-passe%2Fnouveau"))).toBe(
      "/mot-de-passe/nouveau",
    );
  });

  it("lien invalide, type inconnu ou refusé par Supabase : retour à la connexion", async () => {
    const { auth, calls } = fakeLink();
    expect(await completeEmailLink({ auth }, new URLSearchParams(""))).toBe(INVALID_LINK_REDIRECT);
    expect(await completeEmailLink({ auth }, new URLSearchParams("token_hash=abc&type=sms"))).toBe(INVALID_LINK_REDIRECT);
    expect(await completeEmailLink({ auth }, new URLSearchParams("token_hash=&type=recovery"))).toBe(INVALID_LINK_REDIRECT);
    expect(calls.verifyOtp).toHaveLength(0);

    const refused = fakeLink(authError(403, "otp_expired"));
    expect(await completeEmailLink({ auth: refused.auth }, new URLSearchParams("token_hash=abc&type=recovery"))).toBe(
      INVALID_LINK_REDIRECT,
    );
    expect(INVALID_LINK_REDIRECT).toBe("/connexion?erreur=lien");
  });
});
