import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "@/db/testing";
import { users } from "@/db/schema";
import { ProvisionOptionsSchema, provisionDashboardUser } from "./provision";
import { authError, createFakeAdmin } from "./testing";
import { AppUserConflictError, findAppUserById } from "./users";

const APP_URL = "https://app.exemple.fr";
const NEW_ID = "5d1c9a8e-2b3f-4c6d-9e0f-1a2b3c4d5e6f";
const EXISTING_ID = "8a8b8c8d-1111-4111-8111-111111111111";

let t: TestDb;

beforeEach(async () => {
  t = await createTestDb();
});

afterEach(async () => {
  await t.close();
});

const opts = (input: Record<string, unknown>) => ProvisionOptionsSchema.parse(input);

describe("ProvisionOptionsSchema", () => {
  it("valeurs par défaut : propriétaire, mot de passe temporaire", () => {
    expect(opts({ email: " Dirigeant@Exemple.fr ", name: " Claire Martin " })).toEqual({
      email: "dirigeant@exemple.fr",
      name: "Claire Martin",
      role: "proprietaire",
      invite: false,
      resetPassword: false,
      resetMfa: false,
    });
    expect(opts({ email: "a@exemple.fr" }).name).toBeNull();
  });

  it("refuse email ou rôle invalides", () => {
    expect(ProvisionOptionsSchema.safeParse({ email: "nope" }).success).toBe(false);
    expect(ProvisionOptionsSchema.safeParse({}).success).toBe(false);
    expect(ProvisionOptionsSchema.safeParse({ email: "a@exemple.fr", role: "admin" }).success).toBe(false);
    expect(ProvisionOptionsSchema.safeParse({ email: "a@exemple.fr", role: "employe" }).success).toBe(true);
  });
});

describe("provisionDashboardUser", () => {
  it("nouveau propriétaire : compte Auth confirmé avec mot de passe temporaire + ligne users", async () => {
    const { admin, calls } = createFakeAdmin();
    const res = await provisionDashboardUser(
      { admin, db: t.db, appUrl: APP_URL, generatePassword: () => "Temp-Password-1234567" },
      opts({ email: "dirigeant@exemple.fr", name: "Claire Martin" }),
    );
    expect(calls.createUser).toEqual([
      {
        email: "dirigeant@exemple.fr",
        password: "Temp-Password-1234567",
        email_confirm: true,
        user_metadata: { full_name: "Claire Martin" },
      },
    ]);
    expect(res).toMatchObject({
      userId: NEW_ID,
      role: "proprietaire",
      authUserCreated: true,
      appUserCreated: true,
      invited: false,
      temporaryPassword: "Temp-Password-1234567",
    });
    expect(await findAppUserById(t.db, NEW_ID)).toMatchObject({
      email: "dirigeant@exemple.fr",
      fullName: "Claire Martin",
      role: "proprietaire",
      active: true,
    });
  });

  it("invitation : email Supabase avec retour vers /auth/callback, aucun mot de passe affiché", async () => {
    const { admin, calls } = createFakeAdmin();
    const res = await provisionDashboardUser(
      { admin, db: t.db, appUrl: APP_URL },
      opts({ email: "employe@exemple.fr", role: "employe", invite: true }),
    );
    expect(calls.createUser).toHaveLength(0);
    expect(calls.inviteUserByEmail).toEqual([
      {
        email: "employe@exemple.fr",
        options: { data: undefined, redirectTo: `${APP_URL}/auth/callback?suivant=%2Fmot-de-passe%2Fnouveau` },
      },
    ]);
    expect(res).toMatchObject({ invited: true, temporaryPassword: null, role: "employe" });
    expect(await findAppUserById(t.db, NEW_ID)).toMatchObject({ role: "employe" });
  });

  it("compte Auth existant (recherche paginée) : rien n'est recréé, la ligne users est mise à jour", async () => {
    const filler = Array.from({ length: 1000 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      email: `autre${i}@exemple.fr`,
    }));
    const { admin, calls } = createFakeAdmin({
      existingUsers: [...filler, { id: EXISTING_ID, email: "Dirigeant@Exemple.fr" }],
    });
    await t.db.insert(users).values({ id: EXISTING_ID, email: "dirigeant@exemple.fr", fullName: "Nom conservé", role: "employe", active: false });

    const res = await provisionDashboardUser({ admin, db: t.db, appUrl: APP_URL }, opts({ email: "dirigeant@exemple.fr", invite: true }));
    expect(calls.listUsers.map((p) => p?.page)).toEqual([1, 2]);
    expect(calls.createUser).toHaveLength(0);
    expect(calls.inviteUserByEmail).toHaveLength(0);
    expect(calls.updateUserById).toHaveLength(0);
    expect(res).toMatchObject({ userId: EXISTING_ID, authUserCreated: false, appUserCreated: false, temporaryPassword: null });
    expect(res.notes.join(" ")).toContain("--invite ignoré");
    expect(await findAppUserById(t.db, EXISTING_ID)).toMatchObject({
      role: "proprietaire",
      active: true,
      fullName: "Nom conservé",
    });
  });

  it("--reset-password et --reset-mfa sur un compte existant", async () => {
    const { admin, calls } = createFakeAdmin({
      existingUsers: [{ id: EXISTING_ID, email: "dirigeant@exemple.fr" }],
      factorsByUser: { [EXISTING_ID]: [{ id: "f-1" }, { id: "f-2" }] },
    });
    const res = await provisionDashboardUser(
      { admin, db: t.db, appUrl: APP_URL, generatePassword: () => "Nouveau-Temp-987654321" },
      opts({ email: "dirigeant@exemple.fr", resetPassword: true, resetMfa: true }),
    );
    expect(calls.updateUserById).toEqual([{ uid: EXISTING_ID, attributes: { password: "Nouveau-Temp-987654321" } }]);
    expect(calls.deleteFactor).toEqual([
      { id: "f-1", userId: EXISTING_ID },
      { id: "f-2", userId: EXISTING_ID },
    ]);
    expect(res).toMatchObject({ temporaryPassword: "Nouveau-Temp-987654321", mfaFactorsRemoved: 2, appUserCreated: true });
  });

  it("conflit : email présent dans users avec un autre identifiant → aucune création", async () => {
    await t.db.insert(users).values({ id: EXISTING_ID, email: "dirigeant@exemple.fr", role: "proprietaire" });
    const { admin, calls } = createFakeAdmin();
    await expect(
      provisionDashboardUser({ admin, db: t.db, appUrl: APP_URL }, opts({ email: "dirigeant@exemple.fr" })),
    ).rejects.toBeInstanceOf(AppUserConflictError);
    expect(calls.createUser).toHaveLength(0);
  });

  it("échec de création Supabase : erreur explicite (code seulement), aucune ligne users", async () => {
    const { admin } = createFakeAdmin({ createError: authError(422, "weak_password") });
    await expect(
      provisionDashboardUser({ admin, db: t.db, appUrl: APP_URL }, opts({ email: "dirigeant@exemple.fr" })),
    ).rejects.toThrow("Création du compte impossible : weak_password");
    expect(await findAppUserById(t.db, NEW_ID)).toBeNull();
  });
});
