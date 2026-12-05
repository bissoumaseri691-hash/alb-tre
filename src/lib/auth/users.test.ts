import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "@/db/testing";
import { users } from "@/db/schema";
import { AppUserConflictError, findAppUserByEmail, findAppUserById, upsertAppUser } from "./users";

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
});

afterAll(async () => {
  await t.close();
});

describe("upsertAppUser", () => {
  const id = "6e1f0c2a-1111-4111-8111-111111111111";

  it("crée la ligne users avec un email normalisé", async () => {
    const res = await upsertAppUser(t.db, {
      id,
      email: "  Dirigeant@Exemple.FR ",
      fullName: "Claire Martin",
      role: "proprietaire",
    });
    expect(res.created).toBe(true);
    expect(res.user).toMatchObject({ id, email: "dirigeant@exemple.fr", role: "proprietaire", active: true });
    expect(await findAppUserByEmail(t.db, "DIRIGEANT@exemple.fr")).toMatchObject({ id });
  });

  it("met à jour rôle et nom, et réactive un compte désactivé", async () => {
    await t.db.update(users).set({ active: false }).where(eq(users.id, id));
    const res = await upsertAppUser(t.db, { id, email: "dirigeant@exemple.fr", fullName: "Claire M.", role: "employe" });
    expect(res.created).toBe(false);
    expect(res.user).toMatchObject({ fullName: "Claire M.", role: "employe", active: true });
  });

  it("refuse un email déjà rattaché à un autre identifiant", async () => {
    await expect(
      upsertAppUser(t.db, {
        id: "6e1f0c2a-2222-4222-8222-222222222222",
        email: "dirigeant@exemple.fr",
        fullName: null,
        role: "proprietaire",
      }),
    ).rejects.toBeInstanceOf(AppUserConflictError);
  });

  it("findAppUserById renvoie null pour un identifiant inconnu", async () => {
    expect(await findAppUserById(t.db, "6e1f0c2a-9999-4999-8999-999999999999")).toBeNull();
  });
});
