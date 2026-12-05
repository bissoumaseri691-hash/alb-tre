import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agentRuns, settings } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { AGENT_KEYS } from "@/lib/domain";
import { setSetting, SETTINGS_DEFAULTS } from "@/lib/settings";
import { capEurToMicroEur, getAgentControl, getAiBudgetStatus, listAgentControls } from "./control";

let t: TestDb;
const NOW = new Date("2026-11-09T10:00:00.000Z");

async function setAgents(mutate: (a: typeof SETTINGS_DEFAULTS.agents) => void) {
  const value = structuredClone(SETTINGS_DEFAULTS.agents);
  mutate(value);
  await setSetting(t.db, "agents", value, null);
}

async function spend(microEur: number, createdAt = "2026-11-03T10:00:00.000Z") {
  await t.db.insert(agentRuns).values({
    agent: "devis",
    step: "redaction",
    status: "ok",
    costMicroEur: microEur,
    createdAt: new Date(createdAt),
  });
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

describe("getAgentControl — interrupteurs et simulation", () => {
  it("valeurs par défaut : collecte active, critique, en simulation (simulation globale)", async () => {
    const control = await getAgentControl(t.db, "collecte", NOW);
    expect(control).toEqual({
      agent: "collecte",
      enabled: true,
      simulation: true,
      critical: true,
      aiBudgetExceeded: false,
      canRun: true,
    });
  });

  it("agent arrêté : canRun faux, avec une raison lisible", async () => {
    const control = await getAgentControl(t.db, "relances", NOW);
    expect(control.enabled).toBe(false);
    expect(control.canRun).toBe(false);
    expect(control.reason).toContain("arrêté");
  });

  it("simulation = simulation globale OU simulation de l'agent", async () => {
    await setAgents((a) => {
      a.simulationGlobale = false;
      a.agents.pub = { actif: true, simulation: true, critique: false };
    });
    expect((await getAgentControl(t.db, "collecte", NOW)).simulation).toBe(false);
    expect((await getAgentControl(t.db, "pub", NOW)).simulation).toBe(true);

    await setAgents((a) => {
      a.simulationGlobale = true;
      a.agents.collecte.simulation = false;
    });
    expect((await getAgentControl(t.db, "collecte", NOW)).simulation).toBe(true);
  });
});

describe("getAgentControl — plafond de coût IA mensuel", () => {
  const cap = SETTINGS_DEFAULTS.ia.plafondMensuelEur * 1_000_000;

  beforeEach(async () => {
    await setAgents((a) => {
      a.agents.relances = { actif: true, simulation: false, critique: false };
    });
  });

  it("juste sous le plafond : tout le monde tourne", async () => {
    await spend(cap - 1);
    const control = await getAgentControl(t.db, "relances", NOW);
    expect(control.aiBudgetExceeded).toBe(false);
    expect(control.canRun).toBe(true);
    expect(control.reason).toBeUndefined();
  });

  it("plafond atteint (>=) : agent non critique suspendu, agent critique maintenu", async () => {
    await spend(cap);
    const relances = await getAgentControl(t.db, "relances", NOW);
    expect(relances.aiBudgetExceeded).toBe(true);
    expect(relances.canRun).toBe(false);
    expect(relances.reason).toContain("Plafond");
    expect(relances.reason).toContain("50,00");

    const collecte = await getAgentControl(t.db, "collecte", NOW);
    expect(collecte.aiBudgetExceeded).toBe(true);
    expect(collecte.canRun).toBe(true);
  });

  it("les dépenses du mois précédent ne comptent pas", async () => {
    await spend(cap * 2, "2026-10-31T22:59:59.000Z"); // 31 octobre à Paris
    expect((await getAgentControl(t.db, "relances", NOW)).aiBudgetExceeded).toBe(false);
  });

  it("le plafond suit le réglage ia.plafondMensuelEur", async () => {
    await spend(10_000_000); // 10 €
    await setSetting(t.db, "ia", { ...SETTINGS_DEFAULTS.ia, plafondMensuelEur: 10 }, null);
    expect((await getAgentControl(t.db, "relances", NOW)).canRun).toBe(false);
    await setSetting(t.db, "ia", { ...SETTINGS_DEFAULTS.ia, plafondMensuelEur: 10.5 }, null);
    expect((await getAgentControl(t.db, "relances", NOW)).canRun).toBe(true);
  });

  it("getAiBudgetStatus expose dépense et plafond en micro-euros", async () => {
    await spend(1_234_567);
    expect(await getAiBudgetStatus(t.db, NOW)).toEqual({ spentMicroEur: 1_234_567, capMicroEur: cap, exceeded: false });
  });
});

describe("listAgentControls", () => {
  it("renvoie l'état des 5 agents", async () => {
    const all = await listAgentControls(t.db, NOW);
    expect(all.map((c) => c.agent)).toEqual([...AGENT_KEYS]);
    expect(all.find((c) => c.agent === "veille")?.enabled).toBe(false);
  });
});

describe("capEurToMicroEur", () => {
  it("convertit sans erreur d'arrondi flottant", () => {
    expect(capEurToMicroEur(50)).toBe(50_000_000);
    expect(capEurToMicroEur(0.1)).toBe(100_000);
    expect(capEurToMicroEur(19.99)).toBe(19_990_000);
  });
});
