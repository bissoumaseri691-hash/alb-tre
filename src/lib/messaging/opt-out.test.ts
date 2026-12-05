import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "@/db/testing";
import { contacts, optOuts } from "@/db/schema";
import { addOptOut, hashOptOutValue, InvalidOptOutValueError, isAnyOptedOut, isOptedOut } from "./opt-out";
import { insertContact, resetEnvCache, TEST_OPT_OUT_PEPPER, testEnvValues } from "./test-fixtures";
import { createUnsubscribeToken, processUnsubscribe, readUnsubscribeToken } from "./unsubscribe";
import { createSignedToken } from "./tokens";

let t: TestDb;

beforeAll(async () => {
  for (const [k, v] of Object.entries(testEnvValues())) vi.stubEnv(k, v);
  resetEnvCache();
  t = await createTestDb();
});

afterAll(async () => {
  await t.close();
  vi.unstubAllEnvs();
  resetEnvCache();
});

beforeEach(async () => {
  await t.db.delete(optOuts);
  await t.db.delete(contacts);
});

describe("hachage de la liste d'opposition", () => {
  it("HMAC-SHA256 hexadécimal de la valeur normalisée, poivré", () => {
    const expected = createHmac("sha256", TEST_OPT_OUT_PEPPER).update("marie@exemple.fr").digest("hex");
    expect(hashOptOutValue("email", "  Marie@Exemple.FR ")).toBe(expected);
    expect(hashOptOutValue("email", "marie@exemple.fr")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("normalise les téléphones en E.164 avant hachage", () => {
    expect(hashOptOutValue("phone", "06 12 34 56 78")).toBe(hashOptOutValue("phone", "+33612345678"));
    expect(hashOptOutValue("phone", "0612345678")).not.toBe(hashOptOutValue("phone", "0612345679"));
  });

  it("refuse une valeur invalide", () => {
    expect(() => hashOptOutValue("email", "pas-un-email")).toThrow(InvalidOptOutValueError);
    expect(() => hashOptOutValue("phone", "12")).toThrow(InvalidOptOutValueError);
  });

  it("dépend du poivre", () => {
    const before = hashOptOutValue("email", "a@exemple.fr");
    vi.stubEnv("OPT_OUT_PEPPER", "un-autre-poivre-0123456789");
    resetEnvCache();
    expect(hashOptOutValue("email", "a@exemple.fr")).not.toBe(before);
    vi.stubEnv("OPT_OUT_PEPPER", TEST_OPT_OUT_PEPPER);
    resetEnvCache();
  });
});

describe("addOptOut / isOptedOut", () => {
  it("vérifie l'email ET le téléphone", async () => {
    expect(await isOptedOut(t.db, { email: "marie@exemple.fr", phone: "0612345678" })).toBe(false);
    await addOptOut(t.db, { kind: "phone", value: "06 12 34 56 78", source: "test" });
    expect(await isOptedOut(t.db, { email: "marie@exemple.fr", phone: "+33612345678" })).toBe(true);
    expect(await isOptedOut(t.db, { email: "marie@exemple.fr", phone: null })).toBe(false);
    await addOptOut(t.db, { kind: "email", value: "MARIE@exemple.fr", source: "test" });
    expect(await isOptedOut(t.db, { email: "marie@exemple.fr" })).toBe(true);
  });

  it("ne stocke que le hachage, jamais la valeur", async () => {
    await addOptOut(t.db, { kind: "email", value: "marie@exemple.fr", source: "lien_desinscription" });
    const rows = await t.db.select().from(optOuts);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain("marie");
    expect(rows[0].source).toBe("lien_desinscription");
  });

  it("est idempotent", async () => {
    await addOptOut(t.db, { kind: "email", value: "marie@exemple.fr", source: "a" });
    await addOptOut(t.db, { kind: "email", value: " Marie@Exemple.fr", source: "b" });
    expect(await t.db.select().from(optOuts)).toHaveLength(1);
  });

  it("marque opposition_at sur les contacts correspondants uniquement", async () => {
    const marie = await insertContact(t.db, { email: "marie@exemple.fr", phone: "0612345678" });
    const autre = await insertContact(t.db, { email: "paul@exemple.fr", phone: "0699999999", firstName: "Paul" });
    const sansNormalise = await insertContact(t.db, { email: "Marie@Exemple.fr", emailNormalized: null, phone: null });
    await addOptOut(t.db, { kind: "email", value: "marie@exemple.fr", source: "test" });

    const read = async (id: string) => (await t.db.select().from(contacts).where(eq(contacts.id, id)))[0];
    expect((await read(marie.id)).oppositionAt).toBeInstanceOf(Date);
    expect((await read(sansNormalise.id)).oppositionAt).toBeInstanceOf(Date);
    expect((await read(autre.id)).oppositionAt).toBeNull();

    await addOptOut(t.db, { kind: "phone", value: "+33699999999", source: "test" });
    expect((await read(autre.id)).oppositionAt).toBeInstanceOf(Date);
  });

  it("ignore les valeurs invalides en lecture, refuse en écriture", async () => {
    expect(await isAnyOptedOut(t.db, { emails: ["pas-un-email", null], phones: [undefined, "abc"] })).toBe(false);
    await expect(addOptOut(t.db, { kind: "email", value: "pas-un-email", source: "x" })).rejects.toBeInstanceOf(
      InvalidOptOutValueError,
    );
  });
});

describe("liens de désinscription", () => {
  const NOW = new Date("2026-11-09T10:00:00Z");

  it("le jeton porte la valeur normalisée et un but dédié", () => {
    const token = createUnsubscribeToken({ kind: "email", value: " Marie@Exemple.fr " }, NOW);
    expect(readUnsubscribeToken(token, NOW)).toEqual({ kind: "email", value: "marie@exemple.fr" });
  });

  it("refuse un jeton d'un autre usage (ex. mini-formulaire)", () => {
    const other = createSignedToken({ p: "complement", k: "email", v: "marie@exemple.fr" }, 3600, NOW);
    expect(readUnsubscribeToken(other, NOW)).toBeNull();
    const badKind = createSignedToken({ p: "desinscription", k: "fax", v: "x" }, 3600, NOW);
    expect(readUnsubscribeToken(badKind, NOW)).toBeNull();
  });

  it("reste valable longtemps mais expire", () => {
    const token = createUnsubscribeToken({ kind: "phone", value: "0612345678" }, NOW);
    expect(readUnsubscribeToken(token, new Date("2027-11-01T00:00:00Z"))).not.toBeNull();
    expect(readUnsubscribeToken(token, new Date("2028-06-01T00:00:00Z"))).toBeNull();
  });

  it("processUnsubscribe enregistre l'opposition et renvoie la valeur masquée", async () => {
    const contact = await insertContact(t.db, { email: "marie@exemple.fr" });
    const token = createUnsubscribeToken({ kind: "email", value: "marie@exemple.fr" }, NOW);
    const res = await processUnsubscribe(t.db, token, { now: NOW });
    expect(res).toEqual({ ok: true, kind: "email", masked: "m***@exemple.fr" });
    expect(await isOptedOut(t.db, { email: "marie@exemple.fr" })).toBe(true);
    const [row] = await t.db.select().from(contacts).where(eq(contacts.id, contact.id));
    expect(row.oppositionAt).toBeInstanceOf(Date);
    // Rejouer le lien ne crée rien de plus.
    expect((await processUnsubscribe(t.db, token, { now: NOW })).ok).toBe(true);
    expect(await t.db.select().from(optOuts)).toHaveLength(1);
  });

  it("processUnsubscribe refuse un jeton altéré sans rien écrire", async () => {
    const token = createUnsubscribeToken({ kind: "email", value: "marie@exemple.fr" }, NOW);
    const res = await processUnsubscribe(t.db, `${token.slice(0, -2)}xx`, { now: NOW });
    expect(res).toEqual({ ok: false, reason: "jeton_invalide" });
    expect(await processUnsubscribe(t.db, null, { now: NOW })).toEqual({ ok: false, reason: "jeton_invalide" });
    expect(await t.db.select().from(optOuts)).toHaveLength(0);
  });
});
