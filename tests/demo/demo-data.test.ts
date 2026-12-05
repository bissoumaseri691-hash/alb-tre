/**
 * Données de démonstration : rejouables, fictives, et couvrant les écrans (statuts variés,
 * validations en attente, erreur d'agent, demandes de l'employé).
 */
import { count, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentRuns, approvals, contacts, jobs, leads, messages, quotes, templates } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { __resetEnvForTests } from "@/lib/env";
import { getSetting } from "@/lib/settings";
import { DEMO_EMPLOYEE_ID, DEMO_LEADS, EMPLOYEE_LEAD_KEYS, seedDemo } from "../../scripts/demo-data";

let t: TestDb;

beforeEach(async () => {
  vi.stubEnv("APP_ENV", "test");
  vi.stubEnv("TOKEN_SIGNING_SECRET", "secret-de-demo-0123456789-abcdefghijklmnop");
  vi.stubEnv("OPT_OUT_PEPPER", "poivre-de-demo-0123456789");
  __resetEnvForTests();
  t = await createTestDb();
});

afterEach(async () => {
  await t.close();
  vi.unstubAllEnvs();
  __resetEnvForTests();
});

describe("données de démonstration", () => {
  it("installe 17 demandes fictives aux statuts variés, et se rejoue sans doublon", async () => {
    const first = await seedDemo(t.db, { now: new Date("2026-12-05T10:00:00Z") });
    expect(first.created).toBe(DEMO_LEADS.length);

    const statuses = new Set((await t.db.select({ s: leads.status }).from(leads)).map((r) => r.s));
    for (const s of ["nouveau", "a_completer", "qualifie", "devis_a_valider", "devis_valide", "visite_prevue", "signe", "perdu", "rejete"]) {
      expect(statuses, s).toContain(s);
    }

    // Deux messages à valider (agent 1) et un pré-devis (agent 2, Nadia).
    const pending = await t.db.select().from(approvals).where(eq(approvals.status, "en_attente"));
    expect(pending.map((a) => a.type).sort()).toEqual(["devis", "message", "message"]);
    // Phases 2 et 3 : un devis validé et numéroté (Bruno), son intervention planifiée.
    const allQuotes = await t.db.select().from(quotes);
    expect(allQuotes.map((q) => q.status).sort()).toEqual(["a_valider", "valide"]);
    expect(allQuotes.find((q) => q.status === "valide")?.number).toMatch(/^D2026-\d{4}$/);
    expect((await t.db.select().from(jobs)).map((j) => j.status)).toEqual(["planifie"]);
    expect((await t.db.select().from(messages)).some((m) => m.status === "simule")).toBe(true);
    expect((await t.db.select().from(agentRuns)).some((r) => r.status === "erreur")).toBe(true);
    expect((await t.db.select().from(templates)).every((tpl) => tpl.approvedAt === null)).toBe(true);
    expect((await getSetting(t.db, "agents")).simulationGlobale).toBe(true);

    const assigned = await t.db.select({ id: leads.id }).from(leads).where(eq(leads.assignedTo, DEMO_EMPLOYEE_ID));
    expect(assigned).toHaveLength(EMPLOYEE_LEAD_KEYS.length);

    const again = await seedDemo(t.db, { now: new Date("2026-12-06T10:00:00Z") });
    expect(again.created).toBe(0);
    expect(again.leads).toEqual(first.leads);
    const [{ n }] = await t.db.select({ n: count() }).from(leads);
    // + Nadia et Bruno (vitres : pré-devis, devis validé et intervention).
    expect(n).toBe(DEMO_LEADS.length + 2);
  });

  it("coordonnées fictives uniquement (emails example.fr, numéros des tranches réservées)", async () => {
    await seedDemo(t.db);
    for (const c of await t.db.select().from(contacts)) {
      if (c.email) expect(c.email).toMatch(/@example\.fr$/);
      if (c.phoneE164) expect(c.phoneE164).toMatch(/^\+33(19900|63998)\d{4}$/);
    }
  });
});
