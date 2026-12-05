/**
 * Faux Supabase Auth pour les tests (aucun réseau). Chaque méthode enregistre ses appels
 * et renvoie la réponse configurée.
 */
import type { AdminAuthPort, FactorSummary, MfaPort } from "./ports";
import type { AuthErrorLike } from "./types";

type Result<T> = { data: T | null; error: AuthErrorLike | null };

export const authError = (status: number | undefined, code?: string): AuthErrorLike => ({
  message: `erreur simulée ${code ?? status ?? ""}`,
  status,
  code,
});

export type FakeMfaOptions = {
  factors?: FactorSummary[];
  listFactorsError?: AuthErrorLike | null;
  enrollResult?: Result<{ id: string; totp: { qr_code: string; secret: string; uri: string } }>;
  verifyError?: AuthErrorLike | null;
  currentLevel?: string | null;
  levelError?: AuthErrorLike | null;
};

export function createFakeMfa(opts: FakeMfaOptions = {}) {
  const calls = {
    enroll: [] as Array<Parameters<MfaPort["enroll"]>[0]>,
    challengeAndVerify: [] as Array<Parameters<MfaPort["challengeAndVerify"]>[0]>,
    unenroll: [] as Array<Parameters<MfaPort["unenroll"]>[0]>,
    listFactors: 0,
  };
  const factors = opts.factors ?? [];
  const mfa: MfaPort = {
    async getAuthenticatorAssuranceLevel() {
      if (opts.levelError) return { data: null, error: opts.levelError };
      const hasVerified = factors.some((f) => f.status === "verified");
      return {
        data: { currentLevel: opts.currentLevel ?? "aal1", nextLevel: hasVerified ? "aal2" : "aal1" },
        error: null,
      };
    },
    async listFactors() {
      calls.listFactors++;
      if (opts.listFactorsError) return { data: null, error: opts.listFactorsError };
      return {
        data: {
          all: factors,
          totp: factors.filter((f) => f.factor_type === "totp" && f.status === "verified"),
        },
        error: null,
      };
    },
    async enroll(params) {
      calls.enroll.push(params);
      return (
        opts.enrollResult ?? {
          data: {
            id: "9b2f4c1e-5a6d-4e7f-8a9b-0c1d2e3f4a5b",
            totp: {
              qr_code: 'data:image/svg+xml;utf-8,<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1v1H0z" fill="#000"/></svg>',
              secret: "JBSWY3DPEHPK3PXP",
              uri: "otpauth://totp/Exemple:x@exemple.fr?secret=JBSWY3DPEHPK3PXP&issuer=Exemple",
            },
          },
          error: null,
        }
      );
    },
    async challengeAndVerify(params) {
      calls.challengeAndVerify.push(params);
      return opts.verifyError ? { data: null, error: opts.verifyError } : { data: {}, error: null };
    },
    async unenroll(params) {
      calls.unenroll.push(params);
      return { data: { id: params.factorId }, error: null };
    },
  };
  return { mfa, calls };
}

export type FakeAdminOptions = {
  existingUsers?: Array<{ id: string; email?: string }>;
  factorsByUser?: Record<string, Array<{ id: string }>>;
  createError?: AuthErrorLike | null;
  newUserId?: string;
};

export function createFakeAdmin(opts: FakeAdminOptions = {}) {
  const users = [...(opts.existingUsers ?? [])];
  const factorsByUser: Record<string, Array<{ id: string }>> = { ...(opts.factorsByUser ?? {}) };
  const calls = {
    createUser: [] as Array<Parameters<AdminAuthPort["createUser"]>[0]>,
    inviteUserByEmail: [] as Array<{ email: string; options?: { data?: object; redirectTo?: string } }>,
    listUsers: [] as Array<{ page?: number; perPage?: number } | undefined>,
    updateUserById: [] as Array<{ uid: string; attributes: { password?: string } }>,
    deleteFactor: [] as Array<{ id: string; userId: string }>,
  };
  const newId = opts.newUserId ?? "5d1c9a8e-2b3f-4c6d-9e0f-1a2b3c4d5e6f";
  const admin: AdminAuthPort = {
    async createUser(attributes) {
      calls.createUser.push(attributes);
      if (opts.createError) return { data: { user: null }, error: opts.createError };
      users.push({ id: newId, email: attributes.email });
      return { data: { user: { id: newId } }, error: null };
    },
    async inviteUserByEmail(email, options) {
      calls.inviteUserByEmail.push({ email, options });
      users.push({ id: newId, email });
      return { data: { user: { id: newId } }, error: null };
    },
    async listUsers(params) {
      calls.listUsers.push(params);
      const page = params?.page ?? 1;
      const perPage = params?.perPage ?? 50;
      return { data: { users: users.slice((page - 1) * perPage, page * perPage) }, error: null };
    },
    async updateUserById(uid, attributes) {
      calls.updateUserById.push({ uid, attributes });
      return { data: { user: { id: uid } }, error: null };
    },
    mfa: {
      async listFactors({ userId }) {
        return { data: { factors: factorsByUser[userId] ?? [] }, error: null };
      },
      async deleteFactor(params) {
        calls.deleteFactor.push(params);
        factorsByUser[params.userId] = (factorsByUser[params.userId] ?? []).filter((f) => f.id !== params.id);
        return { data: { id: params.id }, error: null };
      },
    },
  };
  return { admin, calls, users };
}
