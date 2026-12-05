import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "@/db/testing";
import { users } from "@/db/schema";
import { evaluateAccess } from "./access";
import { createUnavailableSupabaseClient, resolveE2eUserId } from "./e2e";
import type { SessionAuthPort } from "./ports";
import {
  hasVerifiedTotp,
  hasVerifiedTotpIn,
  resolveCurrentUser,
  resolveE2eCurrentUser,
  resolveSessionContext,
} from "./session-core";
import { authError, createFakeMfa, type FakeMfaOptions } from "./testing";
import { findAppUserById } from "./users";

const OWNER_ID = "0a7f3c1e-1111-4111-8111-111111111111";
const EMPLOYEE_ID = "0a7f3c1e-2222-4222-8222-222222222222";
const INACTIVE_ID = "0a7f3c1e-3333-4333-8333-333333333333";
const UNKNOWN_ID = "0a7f3c1e-4444-4444-8444-444444444444";

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
  await t.db.insert(users).values([
    { id: OWNER_ID, email: "dirigeant@exemple.fr", fullName: "Claire Martin", role: "proprietaire" },
    { id: EMPLOYEE_ID, email: "employe@exemple.fr", fullName: "Karim Benali", role: "employe" },
    { id: INACTIVE_ID, email: "ancien@exemple.fr", fullName: null, role: "employe", active: false },
  ]);
});

afterAll(async () => {
  await t.close();
});

function fakeAuth(
  claims: unknown,
  mfaOpts: FakeMfaOptions = {},
  getClaimsError: { message: string; status?: number } | null = null,
): SessionAuthPort {
  const { mfa } = createFakeMfa(mfaOpts);
  return {
    async getClaims() {
      if (getClaimsError) return { data: null, error: getClaimsError };
      return claims === null ? { data: null, error: null } : { data: { claims }, error: null };
    },
    mfa,
  };
}

const resolve = (auth: SessionAuthPort) =>
  resolveCurrentUser({ auth, loadUser: (id) => findAppUserById(t.db, id) });

describe("resolveCurrentUser", () => {
  it("sans session : null", async () => {
    expect(await resolve(fakeAuth(null))).toBeNull();
  });

  it("jeton invalide ou expiré (erreur getClaims) : null", async () => {
    expect(await resolve(fakeAuth({ sub: OWNER_ID }, {}, authError(401, "bad_jwt")))).toBeNull();
  });

  it("revendications malformées, rôle non authentifié ou session anonyme : null", async () => {
    expect(await resolve(fakeAuth({ sub: "pas-un-uuid", role: "authenticated" }))).toBeNull();
    expect(await resolve(fakeAuth({ sub: OWNER_ID, role: "anon" }))).toBeNull();
    expect(await resolve(fakeAuth({ role: "authenticated" }))).toBeNull();
    expect(await resolve(fakeAuth({ sub: OWNER_ID, role: "authenticated", is_anonymous: true }))).toBeNull();
    expect(await resolve(fakeAuth("chaîne"))).toBeNull();
  });

  it("compte Auth sans ligne users : null", async () => {
    expect(await resolve(fakeAuth({ sub: UNKNOWN_ID, role: "authenticated", aal: "aal1" }))).toBeNull();
  });

  it("compte désactivé : null", async () => {
    expect(await resolve(fakeAuth({ sub: INACTIVE_ID, role: "authenticated", aal: "aal1" }))).toBeNull();
  });

  it("propriétaire en aal2 : identité et rôle lus en base (pas dans le jeton)", async () => {
    const user = await resolve(
      fakeAuth(
        { sub: OWNER_ID, role: "authenticated", aal: "aal2", email: "autre@pirate.example", user_role: "employe" },
        { currentLevel: "aal2" },
      ),
    );
    expect(user).toEqual({
      id: OWNER_ID,
      email: "dirigeant@exemple.fr",
      role: "proprietaire",
      fullName: "Claire Martin",
      aal: "aal2",
    });
  });

  it("aal2 exige l'accord du jeton vérifié ET de la session", async () => {
    const claimsAal2 = { sub: OWNER_ID, role: "authenticated", aal: "aal2" };
    const claimsAal1 = { sub: OWNER_ID, role: "authenticated", aal: "aal1" };
    expect((await resolve(fakeAuth(claimsAal2, { currentLevel: "aal1" })))?.aal).toBe("aal1");
    expect((await resolve(fakeAuth(claimsAal1, { currentLevel: "aal2" })))?.aal).toBe("aal1");
    expect((await resolve(fakeAuth(claimsAal2, { levelError: authError(500) })))?.aal).toBe("aal1");
    expect((await resolve(fakeAuth({ sub: OWNER_ID, role: "authenticated" }, { currentLevel: "aal2" })))?.aal).toBe(
      "aal1",
    );
  });

  it("employé en aal1", async () => {
    const user = await resolve(fakeAuth({ sub: EMPLOYEE_ID, role: "authenticated", aal: "aal1" }));
    expect(user).toMatchObject({ id: EMPLOYEE_ID, role: "employe", aal: "aal1" });
  });
});

describe("resolveE2eCurrentUser (connexion de test)", () => {
  const viaHook = (userId: string) => resolveE2eCurrentUser({ userId, loadUser: (id) => findAppUserById(t.db, id) });

  it("compte existant et actif : identité et rôle lus en base, niveau aal2", async () => {
    expect(await viaHook(OWNER_ID)).toEqual({
      id: OWNER_ID,
      email: "dirigeant@exemple.fr",
      role: "proprietaire",
      fullName: "Claire Martin",
      aal: "aal2",
    });
    expect(await viaHook(EMPLOYEE_ID)).toMatchObject({ id: EMPLOYEE_ID, role: "employe", aal: "aal2" });
    // Le propriétaire accède au tableau de bord sans étape de double facteur.
    expect(evaluateAccess(await viaHook(OWNER_ID), { ownerOnly: true }).kind).toBe("allow");
    // Un employé reste un employé : les pages du propriétaire lui restent fermées.
    expect(evaluateAccess(await viaHook(EMPLOYEE_ID), { ownerOnly: true }).kind).toBe("forbidden");
  });

  it("compte désactivé : personne n'est connecté", async () => {
    expect(await viaHook(INACTIVE_ID)).toBeNull();
  });

  it("compte inconnu : personne n'est connecté", async () => {
    expect(await viaHook(UNKNOWN_ID)).toBeNull();
  });

  it("le chargeur renvoie une autre ligne que celle demandée : refusé", async () => {
    const wrongRow = await findAppUserById(t.db, OWNER_ID);
    expect(await resolveE2eCurrentUser({ userId: EMPLOYEE_ID, loadUser: async () => wrongRow })).toBeNull();
  });

  it("compte désactivé après coup : refusé dès la requête suivante (relu en base à chaque fois)", async () => {
    const id = "0a7f3c1e-5555-4555-8555-555555555555";
    await t.db.insert(users).values({ id, email: "temporaire@exemple.fr", role: "employe" });
    expect(await viaHook(id)).toMatchObject({ id, aal: "aal2" });
    await t.db.update(users).set({ active: false }).where(eq(users.id, id));
    expect(await viaHook(id)).toBeNull();
    await t.db.delete(users).where(eq(users.id, id));
    expect(await viaHook(id)).toBeNull();
  });
});

describe("resolveSessionContext", () => {
  type FakeClient = { auth: SessionAuthPort };

  function deps(e2eUserId: string | null, auth: SessionAuthPort = fakeAuth(null)) {
    const calls = { createClient: 0, getClaims: 0, loadUser: [] as string[] };
    const counted: SessionAuthPort = {
      async getClaims() {
        calls.getClaims += 1;
        return auth.getClaims();
      },
      mfa: auth.mfa,
    };
    return {
      calls,
      deps: {
        e2eUserId,
        createClient: async (): Promise<FakeClient> => {
          calls.createClient += 1;
          return { auth: counted };
        },
        createUnavailableClient: () => createUnavailableSupabaseClient<FakeClient>(),
        loadUser: async (id: string) => {
          calls.loadUser.push(id);
          return findAppUserById(t.db, id);
        },
      },
    };
  }

  it("connexion de test : utilisateur lu en base, AUCUN client Supabase créé ni appelé", async () => {
    // Une session Supabase d'un AUTRE compte existe : elle n'est même pas consultée.
    const { calls, deps: d } = deps(OWNER_ID, fakeAuth({ sub: EMPLOYEE_ID, role: "authenticated", aal: "aal1" }));
    const context = await resolveSessionContext(d);
    expect(context.viaE2eHook).toBe(true);
    expect(context.user).toMatchObject({ id: OWNER_ID, role: "proprietaire", aal: "aal2" });
    expect(calls).toEqual({ createClient: 0, getClaims: 0, loadUser: [OWNER_ID] });
    // Le client renvoyé est inutilisable : toute tentative d'appel à Supabase échoue clairement.
    expect(() => context.supabase.auth).toThrow(/Supabase n'est pas utilisé/);
  });

  it("connexion de test, compte désactivé ou inconnu : personne n'est connecté, sans repli sur Supabase", async () => {
    for (const id of [INACTIVE_ID, UNKNOWN_ID]) {
      // Même avec une session Supabase valide du propriétaire, le crochet ne s'y replie pas.
      const { calls, deps: d } = deps(id, fakeAuth({ sub: OWNER_ID, role: "authenticated", aal: "aal2" }, { currentLevel: "aal2" }));
      const context = await resolveSessionContext(d);
      expect(context.user, id).toBeNull();
      expect(context.viaE2eHook).toBe(true);
      expect(calls.createClient).toBe(0);
      expect(calls.getClaims).toBe(0);
      expect(evaluateAccess(context.user).kind).toBe("login");
    }
  });

  it("crochet inactif : session Supabase vérifiée, exactement comme resolveCurrentUser", async () => {
    const auth = fakeAuth({ sub: EMPLOYEE_ID, role: "authenticated", aal: "aal1" });
    const { calls, deps: d } = deps(null, auth);
    const context = await resolveSessionContext(d);
    expect(context.viaE2eHook).toBe(false);
    expect(context.user).toEqual(await resolve(auth));
    expect(context.user).toMatchObject({ id: EMPLOYEE_ID, aal: "aal1" });
    expect(calls.createClient).toBe(1);
    expect(calls.getClaims).toBe(1);

    const none = deps(null, fakeAuth(null));
    expect((await resolveSessionContext(none.deps)).user).toBeNull();
    expect(none.calls.createClient).toBe(1);
    expect(none.calls.loadUser).toEqual([]);
  });

  it("crochet inactif : le propriétaire sans double facteur reste en aal1 (pas d'élévation)", async () => {
    const { deps: d } = deps(null, fakeAuth({ sub: OWNER_ID, role: "authenticated", aal: "aal1" }));
    const context = await resolveSessionContext(d);
    expect(context.user).toMatchObject({ id: OWNER_ID, aal: "aal1" });
    expect(evaluateAccess(context.user).kind).toBe("mfa");
  });

  it("quelle que soit la configuration, jamais un compte désactivé ou inconnu ; jamais le crochet en production", async () => {
    const nodeEnvs = ["production", "development", "test", undefined] as const;
    const appEnvs = ["development", "test", "staging", "production", undefined] as const;
    const ids = [OWNER_ID, EMPLOYEE_ID, INACTIVE_ID, UNKNOWN_ID, undefined, "pas-un-uuid"] as const;
    let viaHook = 0;
    for (const nodeEnv of nodeEnvs) {
      for (const appEnv of appEnvs) {
        for (const e2eUserId of ids) {
          const label = JSON.stringify({ nodeEnv, appEnv, e2eUserId });
          // Aucune session Supabase : seul le crochet pourrait connecter quelqu'un.
          const { calls, deps: d } = deps(resolveE2eUserId({ nodeEnv, appEnv, e2eUserId }));
          const context = await resolveSessionContext(d);
          const hookAllowed = nodeEnv !== "production" && appEnv === "test";
          const validAccount = e2eUserId === OWNER_ID || e2eUserId === EMPLOYEE_ID;
          if (hookAllowed && validAccount) {
            viaHook += 1;
            expect(context.user, label).toMatchObject({ id: e2eUserId, aal: "aal2" });
            expect(calls.createClient, label).toBe(0);
          } else {
            expect(context.user, label).toBeNull();
          }
          expect(context.user?.id, label).not.toBe(INACTIVE_ID);
          expect(context.user?.id, label).not.toBe(UNKNOWN_ID);
          if (nodeEnv === "production" || appEnv !== "test") {
            expect(context.viaE2eHook, label).toBe(false);
            expect(calls.createClient, label).toBe(1);
          }
        }
      }
    }
    // 3 valeurs de NODE_ENV hors production × APP_ENV=test × 2 comptes actifs.
    expect(viaHook).toBe(6);
  });
});

describe("hasVerifiedTotp", () => {
  it("vrai seulement avec un TOTP vérifié", async () => {
    expect(
      await hasVerifiedTotp(
        fakeAuth(null, { factors: [{ id: "f1", factor_type: "totp", status: "verified" }] }),
      ),
    ).toBe(true);
    expect(
      await hasVerifiedTotp(
        fakeAuth(null, { factors: [{ id: "f1", factor_type: "totp", status: "unverified" }] }),
      ),
    ).toBe(false);
    expect(await hasVerifiedTotp(fakeAuth(null, { factors: [] }))).toBe(false);
    expect(await hasVerifiedTotp(fakeAuth(null, { listFactorsError: authError(500) }))).toBe(false);
  });

  it("hasVerifiedTotpIn lit les facteurs renvoyés à la connexion", () => {
    expect(hasVerifiedTotpIn(undefined)).toBe(false);
    expect(hasVerifiedTotpIn([{ factor_type: "phone", status: "verified" }])).toBe(false);
    expect(hasVerifiedTotpIn([{ factor_type: "totp", status: "unverified" }])).toBe(false);
    expect(hasVerifiedTotpIn([{ factor_type: "totp", status: "verified" }])).toBe(true);
  });
});
