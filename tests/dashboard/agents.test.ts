/**
 * Écran « Agents » (étape 6) : état des interrupteurs, coût IA du mois, statistiques par agent,
 * journal en lecture seule, et actions réservées au propriétaire.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agentRuns, settings, users } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { logAgentRun } from "@/lib/agents";
import type { CurrentUser } from "@/lib/auth/types";
import {
  AGENT_RUNS_PAGE_SIZE,
  budgetView,
  displayRunError,
  isFailedRun,
  loadAgentsPage,
  setAgentSwitch,
  setGlobalSimulation,
} from "@/lib/dashboard/agents";
import { getSetting, seedDefaultSettings, setSetting } from "@/lib/settings";

let t: TestDb;
let owner: CurrentUser;
let employee: CurrentUser;

/** 15 novembre 2026, midi à Paris. */
const NOW = new Date("2026-11-15T11:00:00.000Z");

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

beforeAll(async () => {
  t = await createTestDb();
  owner = { id: randomUUID(), email: "patron@exemple.fr", role: "proprietaire", fullName: "Patron", aal: "aal2" };
  employee = { id: randomUUID(), email: "employe@exemple.fr", role: "employe", fullName: "Employé", aal: "aal1" };
  await t.db.insert(users).values([
    { id: owner.id, email: owner.email, role: "proprietaire" },
    { id: employee.id, email: employee.email, role: "employe" },
  ]);
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  await t.db.delete(agentRuns);
  await t.db.delete(settings);
  await seedDefaultSettings(t.db);
});

describe("fonctions pures", () => {
  it("barre du budget bornée, plafond atteint au seuil exact", () => {
    expect(budgetView(25_000_000, 50_000_000)).toEqual({ spentMicroEur: 25_000_000, capMicroEur: 50_000_000, ratio: 0.5, exceeded: false });
    expect(budgetView(80_000_000, 50_000_000).ratio).toBe(1);
    expect(budgetView(50_000_000, 50_000_000).exceeded).toBe(true);
    expect(budgetView(0, 0)).toMatchObject({ ratio: 1, exceeded: true });
  });

  it("lignes rouges : erreur et sortie invalide, pas un blocage", () => {
    expect(isFailedRun("erreur")).toBe(true);
    expect(isFailedRun("sortie_invalide")).toBe(true);
    expect(isFailedRun("bloque")).toBe(false);
    expect(isFailedRun("ok")).toBe(false);
  });

  it("erreur affichée : secret masqué, une ligne, longueur bornée", () => {
    expect(displayRunError(null)).toBeNull();
    expect(displayRunError("  \n ")).toBeNull();
    const shown = displayRunError("échec\navec la clé sk-ant-api03-abcdef123456 dans le texte");
    expect(shown).not.toContain("sk-ant");
    expect(shown).not.toContain("\n");
    expect(displayRunError("x".repeat(1000))?.length).toBe(301);
  });
});

describe("lecture de l'écran", () => {
  it("cinq agents dans l'ordre, seul l'agent 1 construit, simulation globale par défaut", async () => {
    const page = await loadAgentsPage(t.db, NOW);
    expect(page.simulationGlobale).toBe(true);
    expect(page.agents.map((a) => a.key)).toEqual(["collecte", "devis", "relances", "pub", "veille"]);
    expect(page.agents.filter((a) => a.available).map((a) => a.key)).toEqual(["collecte", "devis", "relances", "pub", "veille"]);
    const collecte = page.agents[0];
    expect(collecte).toMatchObject({ actif: true, simulation: false, simulationEffective: true, critique: true, canRun: true, reason: null });
    const relances = page.agents.find((a) => a.key === "relances");
    expect(relances).toMatchObject({ actif: false, canRun: false, phase: 3 });
    expect(relances?.reason).toMatch(/arrêté/i);
    expect(page.runs).toEqual([]);
    expect(page.budget).toMatchObject({ spentMicroEur: 0, capMicroEur: 50_000_000, exceeded: false });
  });

  it("statistiques du mois (fuseau de Paris) et journal, sans entrée ni sortie", async () => {
    // 31 octobre 23 h 30 à Paris = mois précédent ; 1er novembre 00 h 30 à Paris = ce mois-ci.
    await logAgentRun(t.db, { agent: "collecte", step: "extraction", status: "ok", costMicroEur: 9_000, createdAt: new Date("2026-10-31T22:30:00.000Z") });
    await logAgentRun(t.db, {
      agent: "collecte",
      step: "extraction",
      status: "ok",
      model: "claude-haiku-5-5",
      inputTokens: 1200,
      outputTokens: 300,
      costMicroEur: 1_500,
      durationMs: 900,
      input: { texte: "Bonjour, je m'appelle Jeanne, 06 12 34 56 78" },
      createdAt: new Date("2026-10-31T23:30:00.000Z"),
    });
    await logAgentRun(t.db, {
      agent: "collecte",
      step: "decision",
      status: "erreur",
      error: "Délai dépassé (Bearer abc.def.ghi)",
      createdAt: new Date("2026-11-10T09:00:00.000Z"),
    });
    await logAgentRun(t.db, { agent: "collecte", step: "extraction", status: "sortie_invalide", costMicroEur: 500, createdAt: new Date("2026-11-12T09:00:00.000Z") });

    const page = await loadAgentsPage(t.db, NOW);
    expect(page.agents[0].month).toEqual({ runs: 3, errors: 2, costMicroEur: 2_000 });
    expect(page.agents[1].month).toEqual({ runs: 0, errors: 0, costMicroEur: 0 });
    expect(page.monthErrors).toBe(2);
    expect(page.budget.spentMicroEur).toBe(2_000);

    expect(page.runs.map((r) => r.step)).toEqual(["extraction", "decision", "extraction", "extraction"]);
    expect(page.runs[0]).toMatchObject({ status: "sortie_invalide", statusLabel: "Sortie invalide", failed: true });
    expect(page.runs[1]).toMatchObject({ status: "erreur", failed: true, agentLabel: "Agent 1 — Collecte et qualification" });
    expect(page.runs[1].error).not.toContain("abc.def.ghi");
    expect(page.runs[2]).toMatchObject({ model: "claude-haiku-5-5", inputTokens: 1200, outputTokens: 300, costMicroEur: 1_500, durationMs: 900, failed: false });
    // Le texte de la demande (entrée) n'est jamais chargé par l'écran.
    expect(JSON.stringify(page.runs)).not.toContain("Jeanne");
  });

  it("journal limité aux 50 plus récentes", async () => {
    const base = Date.parse("2026-11-01T08:00:00.000Z");
    for (let i = 0; i < AGENT_RUNS_PAGE_SIZE + 5; i++) {
      await logAgentRun(t.db, { agent: "collecte", step: `etape-${i}`, status: "ok", createdAt: new Date(base + i * 60_000) });
    }
    const page = await loadAgentsPage(t.db, NOW);
    expect(page.runs).toHaveLength(AGENT_RUNS_PAGE_SIZE);
    expect(page.runs[0].step).toBe(`etape-${AGENT_RUNS_PAGE_SIZE + 4}`);
    expect(page.agents[0].month.runs).toBe(AGENT_RUNS_PAGE_SIZE + 5);
  });

  it("plafond atteint : agent non critique suspendu, raison donnée", async () => {
    const ia = await getSetting(t.db, "ia");
    await setSetting(t.db, "ia", { ...ia, plafondMensuelEur: 1 }, null);
    const agents = await getSetting(t.db, "agents");
    agents.agents.relances.actif = true;
    await setSetting(t.db, "agents", agents, null);
    await logAgentRun(t.db, { agent: "collecte", step: "extraction", status: "ok", costMicroEur: 1_000_000, createdAt: new Date("2026-11-02T08:00:00.000Z") });

    const page = await loadAgentsPage(t.db, NOW);
    expect(page.budget).toMatchObject({ exceeded: true, ratio: 1 });
    expect(page.agents.find((a) => a.key === "collecte")?.canRun).toBe(true);
    const relances = page.agents.find((a) => a.key === "relances");
    expect(relances).toMatchObject({ actif: true, canRun: false });
    expect(relances?.reason).toMatch(/plafond/i);
  });
});

describe("mode simulation global", () => {
  it("le couper exige la confirmation ; le remettre ne l'exige pas", async () => {
    const refused = await setGlobalSimulation(t.db, owner, form({ value: "off" }));
    expect(refused.ok).toBe(false);
    expect((await getSetting(t.db, "agents")).simulationGlobale).toBe(true);

    const wrongConfirm = await setGlobalSimulation(t.db, owner, form({ value: "off", confirm: "peut-etre" }));
    expect(wrongConfirm.ok).toBe(false);

    const done = await setGlobalSimulation(t.db, owner, form({ value: "off", confirm: "oui" }));
    expect(done.ok).toBe(true);
    expect((await getSetting(t.db, "agents")).simulationGlobale).toBe(false);
    const [row] = await t.db.select().from(settings).where(eq(settings.key, "agents"));
    expect(row.updatedBy).toBe(owner.id);

    expect((await setGlobalSimulation(t.db, owner, form({ value: "on" }))).ok).toBe(true);
    expect((await getSetting(t.db, "agents")).simulationGlobale).toBe(true);
  });

  it("refusé à un employé, valeur invalide refusée", async () => {
    const asEmployee = await setGlobalSimulation(t.db, employee, form({ value: "off", confirm: "oui" }));
    expect(asEmployee).toMatchObject({ ok: false });
    expect((await getSetting(t.db, "agents")).simulationGlobale).toBe(true);
    expect((await setGlobalSimulation(t.db, owner, form({ value: "peut-etre" }))).ok).toBe(false);
  });
});

describe("interrupteurs par agent", () => {
  it("chaque interrupteur change un seul champ d'un seul agent", async () => {
    const before = await getSetting(t.db, "agents");
    expect((await setAgentSwitch(t.db, owner, form({ agent: "collecte", field: "actif", value: "off" }))).ok).toBe(true);
    expect((await setAgentSwitch(t.db, owner, form({ agent: "pub", field: "simulation", value: "off" }))).ok).toBe(true);
    expect((await setAgentSwitch(t.db, owner, form({ agent: "devis", field: "critique", value: "off" }))).ok).toBe(true);

    const after = await getSetting(t.db, "agents");
    expect(after.simulationGlobale).toBe(before.simulationGlobale);
    expect(after.agents.collecte).toEqual({ ...before.agents.collecte, actif: false });
    expect(after.agents.pub).toEqual({ ...before.agents.pub, simulation: false });
    expect(after.agents.devis).toEqual({ ...before.agents.devis, critique: false });
    expect(after.agents.relances).toEqual(before.agents.relances);
    expect(after.agents.veille).toEqual(before.agents.veille);

    const page = await loadAgentsPage(t.db, NOW);
    expect(page.agents[0]).toMatchObject({ actif: false, canRun: false });
  });

  it("deux changements simultanés ne s'écrasent pas", async () => {
    await Promise.all([
      setAgentSwitch(t.db, owner, form({ agent: "relances", field: "actif", value: "on" })),
      setAgentSwitch(t.db, owner, form({ agent: "veille", field: "actif", value: "on" })),
    ]);
    const after = await getSetting(t.db, "agents");
    expect(after.agents.relances.actif).toBe(true);
    expect(after.agents.veille.actif).toBe(true);
  });

  it("agent ou champ inconnu, employé : refusé sans rien changer", async () => {
    const before = await getSetting(t.db, "agents");
    expect((await setAgentSwitch(t.db, owner, form({ agent: "inconnu", field: "actif", value: "off" }))).ok).toBe(false);
    expect((await setAgentSwitch(t.db, owner, form({ agent: "collecte", field: "simulationGlobale", value: "off" }))).ok).toBe(false);
    expect((await setAgentSwitch(t.db, owner, form({ agent: "__proto__", field: "actif", value: "off" }))).ok).toBe(false);
    expect((await setAgentSwitch(t.db, employee, form({ agent: "collecte", field: "actif", value: "off" }))).ok).toBe(false);
    expect(await getSetting(t.db, "agents")).toEqual(before);
  });
});
