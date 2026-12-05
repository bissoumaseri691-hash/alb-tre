import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { agentRuns } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { describeError, logAgentRun, redactSecrets, sanitizeErrorText, toJsonbSafe } from "./runs";

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  await t.db.delete(agentRuns);
});

async function load(id: string) {
  const [row] = await t.db.select().from(agentRuns).where(eq(agentRuns.id, id));
  return row;
}

describe("logAgentRun", () => {
  it("écrit une ligne complète et renvoie son identifiant", async () => {
    const createdAt = new Date("2026-11-09T08:30:00.000Z");
    const id = await logAgentRun(t.db, {
      agent: "collecte",
      step: "extraction",
      input: { system: "s", userContent: "u" },
      output: { attempt: 1, parsed: { service: "canape" } },
      model: "claude-haiku-5-5",
      inputTokens: 120,
      outputTokens: 45,
      costMicroEur: 37,
      durationMs: 812,
      status: "ok",
      simulated: true,
      createdAt,
    });
    const row = await load(id);
    expect(row).toMatchObject({
      agent: "collecte",
      step: "extraction",
      leadId: null,
      input: { system: "s", userContent: "u" },
      output: { attempt: 1, parsed: { service: "canape" } },
      model: "claude-haiku-5-5",
      inputTokens: 120,
      outputTokens: 45,
      costMicroEur: 37,
      durationMs: 812,
      status: "ok",
      error: null,
      simulated: true,
    });
    expect(row.createdAt.toISOString()).toBe(createdAt.toISOString());
  });

  it("valeurs par défaut : coût 0, pas de simulation, entrée/sortie nulles, horodatage base", async () => {
    const id = await logAgentRun(t.db, { agent: "veille", step: "notation", status: "bloque" });
    const row = await load(id);
    expect(row).toMatchObject({ costMicroEur: 0, simulated: false, input: null, output: null, model: null });
    expect(row.createdAt).toBeInstanceOf(Date);
  });

  it("stocke en jsonb un texte contenant le caractère NUL (refusé tel quel par Postgres)", async () => {
    const id = await logAgentRun(t.db, {
      agent: "collecte",
      step: "extraction",
      status: "ok",
      input: { userContent: "avant\u0000après" },
    });
    expect((await load(id)).input).toEqual({ userContent: "avantaprès" });
  });

  it("masque les secrets dans le message d'erreur", async () => {
    const id = await logAgentRun(t.db, {
      agent: "collecte",
      step: "extraction",
      status: "erreur",
      error: "401 avec la clé sk-ant-api03-AbCdEf_123 et Bearer abc.def.ghi",
    });
    const { error } = await load(id);
    expect(error).not.toContain("AbCdEf_123");
    expect(error).not.toContain("abc.def.ghi");
    expect(error).toContain("[secret masqué]");
  });

  it("refuse un coût ou des jetons invalides", async () => {
    await expect(logAgentRun(t.db, { agent: "a", step: "s", status: "ok", costMicroEur: -1 })).rejects.toThrow(RangeError);
    await expect(logAgentRun(t.db, { agent: "a", step: "s", status: "ok", costMicroEur: 1.5 })).rejects.toThrow(RangeError);
    await expect(logAgentRun(t.db, { agent: "a", step: "s", status: "ok", inputTokens: -3 })).rejects.toThrow(RangeError);
  });
});

describe("utilitaires du journal", () => {
  it("toJsonbSafe : undefined, bigint, Error, cycles", () => {
    expect(toJsonbSafe(undefined)).toBeNull();
    expect(toJsonbSafe({ n: BigInt(12) })).toEqual({ n: "12" });
    expect(toJsonbSafe({ e: new TypeError("boom") })).toEqual({ e: { name: "TypeError", message: "boom" } });
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(toJsonbSafe(cyclic)).toEqual({ nonSerialisable: true });
  });

  it("redactSecrets reconnaît les jetons courants", () => {
    expect(redactSecrets("bot 123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsawQ")).toBe("bot [secret masqué]");
    expect(redactSecrets("re_1234567890abcdefXYZ")).toBe("[secret masqué]");
    expect(redactSecrets("xkeysib-abc123-def")).toBe("[secret masqué]");
    expect(redactSecrets("rien à masquer")).toBe("rien à masquer");
  });

  it("sanitizeErrorText borne la longueur", () => {
    expect(sanitizeErrorText("x".repeat(5000))).toHaveLength(4001);
  });

  it("describeError inclut le nom et le statut HTTP éventuel", () => {
    const err = Object.assign(new Error("Overloaded"), { name: "OverloadedError", status: 529 });
    expect(describeError(err)).toBe("[OverloadedError 529] Overloaded");
    expect(describeError(new Error("x"))).toBe("[Error] x");
    expect(describeError("texte")).toBe("texte");
    expect(describeError({ weird: true })).toBe("Erreur inconnue");
  });
});
