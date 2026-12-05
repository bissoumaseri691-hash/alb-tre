import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agentRuns, settings } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { setSetting, SETTINGS_DEFAULTS } from "@/lib/settings";
import { monthlyAiCostMicroEur } from "./monthly-cost";

let t: TestDb;

async function run(createdAt: string, costMicroEur: number, agent = "collecte") {
  await t.db.insert(agentRuns).values({ agent, step: "test", status: "ok", costMicroEur, createdAt: new Date(createdAt) });
}

beforeAll(async () => {
  t = await createTestDb();
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  await t.db.delete(agentRuns);
  await t.db.delete(settings);
});

describe("monthlyAiCostMicroEur — mois civil à Paris", () => {
  it("renvoie 0 sans aucune exécution", async () => {
    expect(await monthlyAiCostMicroEur(t.db, new Date("2026-11-09T12:00:00Z"))).toBe(0);
  });

  it("additionne tous les agents du mois, bornes incluses/exclues à la milliseconde", async () => {
    await run("2026-10-31T22:59:59.999Z", 1); // 31 octobre 23:59:59,999 à Paris -> exclu
    await run("2026-10-31T23:00:00.000Z", 10); // 1er novembre 00:00 à Paris -> inclus
    await run("2026-11-15T12:00:00.000Z", 100, "devis"); // autre agent -> inclus
    await run("2026-11-30T22:59:59.999Z", 1000); // 30 novembre 23:59:59,999 à Paris -> inclus
    await run("2026-11-30T23:00:00.000Z", 10000); // 1er décembre 00:00 à Paris -> exclu

    expect(await monthlyAiCostMicroEur(t.db, new Date("2026-11-09T12:00:00Z"))).toBe(1110);
  });

  it("le 31 octobre à 23 h 30 UTC, on est déjà en novembre à Paris", async () => {
    await run("2026-10-15T12:00:00.000Z", 5); // octobre
    await run("2026-10-31T23:10:00.000Z", 7); // novembre (heure de Paris)
    expect(await monthlyAiCostMicroEur(t.db, new Date("2026-10-31T23:30:00Z"))).toBe(7);
    expect(await monthlyAiCostMicroEur(t.db, new Date("2026-10-31T22:30:00Z"))).toBe(5);
  });

  it("été (UTC+2) : le mois commence la veille à 22 h UTC", async () => {
    await run("2026-06-30T21:59:59.000Z", 3); // juin à Paris
    await run("2026-06-30T22:00:00.000Z", 4); // 1er juillet 00:00 à Paris
    expect(await monthlyAiCostMicroEur(t.db, new Date("2026-07-10T12:00:00Z"))).toBe(4);
  });

  it("suit le fuseau des réglages (horaires.fuseau)", async () => {
    await run("2026-10-31T23:00:00.000Z", 10);
    await run("2026-11-01T00:00:00.000Z", 20);
    await setSetting(t.db, "horaires", { ...SETTINGS_DEFAULTS.horaires, fuseau: "UTC" }, null);
    expect(await monthlyAiCostMicroEur(t.db, new Date("2026-11-09T12:00:00Z"))).toBe(20);
  });

  it("gère des montants au-delà de 2^31 (colonne bigint)", async () => {
    await run("2026-11-02T10:00:00.000Z", 3_000_000_000);
    await run("2026-11-03T10:00:00.000Z", 3_000_000_000);
    expect(await monthlyAiCostMicroEur(t.db, new Date("2026-11-09T12:00:00Z"))).toBe(6_000_000_000);
  });
});
