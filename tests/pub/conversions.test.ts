/**
 * Phase 4b — étapes du CRM renvoyées à Meta : dans l'ordre, une seule fois chacune, jamais plus
 * vieilles que 7 jours, rien en simulation ni sans réglage ; rejet noté ; accès refusé signalé.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agentRuns, capiEvents, contacts, quotes, users } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { runCrmConversions, type ConversionsDeps } from "@/agents/pub/conversions";
import { insertContact, insertLead, insertUser } from "@/lib/crm/test-fixtures";
import { createFakeMetaCapiClient, type CrmEvent, type CrmSendResult } from "@/lib/meta/capi";
import { MetaPermissionError } from "@/lib/meta/graph";
import { createFakeTelegramClient, type FakeTelegramClient } from "@/lib/notify";
import { getSetting, seedDefaultSettings, setSetting } from "@/lib/settings";

const NOW = new Date("2026-12-05T10:00:00Z");
let t: TestDb;
let telegram: FakeTelegramClient;

function deps(behaviour?: (e: CrmEvent) => CrmSendResult | Error, overrides: Partial<ConversionsDeps> = {}) {
  const fake = createFakeMetaCapiClient(behaviour);
  const d: ConversionsDeps = { db: t.db, capi: fake.client, capiConfigured: true, telegram, appUrl: "https://app.exemple.fr", now: () => NOW, reportError: () => {}, ...overrides };
  return { d, sent: fake.sent };
}

async function setAgent(actif: boolean, simulation: boolean) {
  const agents = await getSetting(t.db, "agents");
  await setSetting(t.db, "agents", { ...agents, simulationGlobale: simulation, agents: { ...agents.agents, pub: { actif, simulation, critique: false } } }, null);
}

beforeAll(async () => {
  t = await createTestDb();
  await seedDefaultSettings(t.db);
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  for (const table of [agentRuns, contacts, users]) await t.db.delete(table);
  await insertUser(t.db, { role: "proprietaire", telegramChatId: "42" });
  telegram = createFakeTelegramClient();
  await setAgent(true, false);
  const pub = await getSetting(t.db, "publicite");
  await setSetting(t.db, "publicite", { ...pub, pixelId: "555" }, null);
});

describe("étapes renvoyées à Meta", () => {
  it("reçu, qualifié, devis validé, signé : dans l'ordre, une seule fois ; site et vieilles étapes exclus", async () => {
    const c = (await insertContact(t.db)).id;
    const lead = await insertLead(t.db, {
      contactId: c,
      source: "meta_lead_ads",
      sourceRef: "12345678901234567",
      receivedAt: new Date("2026-12-01T09:00:00Z"),
      qualifiedAt: new Date("2026-12-01T09:05:00Z"),
      status: "signe",
      closedAt: new Date("2026-12-04T16:00:00Z"),
    });
    await t.db.insert(quotes).values({ leadId: lead.id, version: 1, number: "D2026-0001", inputs: {}, status: "envoye", validatedAt: new Date("2026-12-02T10:00:00Z") });
    // Reçu il y a 9 jours, qualifié hier : seule la qualification part.
    const old = await insertLead(t.db, { contactId: c, source: "meta_lead_ads", sourceRef: "765432109876543", receivedAt: new Date("2026-11-26T09:00:00Z"), qualifiedAt: new Date("2026-12-04T09:00:00Z") });
    await insertLead(t.db, { contactId: c, source: "site", receivedAt: new Date("2026-12-04T09:00:00Z"), qualifiedAt: new Date("2026-12-04T09:00:00Z") });

    const { d, sent } = deps();
    expect(await runCrmConversions(d)).toEqual({ status: "ok", sent: 5, rejected: 0, ignored: 1 });
    expect(sent.filter((s) => s.event.metaLeadId === "12345678901234567").map((s) => s.event.stage)).toEqual(["recu", "qualifie", "devis_valide", "signe"]);
    const first = sent[0].event;
    // Une seconde après la création du lead (Meta exige un événement postérieur).
    expect(first).toMatchObject({ eventId: `crm-${lead.id}-recu`, eventTime: Date.parse("2026-12-01T09:00:01Z") / 1000 });
    expect(sent.every((s) => s.pixelId === "555")).toBe(true);
    expect(sent.find((s) => s.event.metaLeadId === "765432109876543")?.event.stage).toBe("qualifie");
    const oldRows = await t.db.select().from(capiEvents).where(eq(capiEvents.leadId, old.id));
    expect(oldRows.find((r) => r.stage === "recu")).toMatchObject({ sentAt: null, response: { ignore: "plus de 7 jours" } });

    const again = deps();
    expect(await runCrmConversions(again.d)).toEqual({ status: "ok", sent: 0, rejected: 0, ignored: 0 });
    expect(again.sent).toEqual([]);
  });

  it("événement rejeté par Meta : noté, pas renvoyé ; identifiant invalide : ignoré", async () => {
    const c = (await insertContact(t.db)).id;
    const lead = await insertLead(t.db, { contactId: c, source: "meta_lead_ads", sourceRef: "111111111111111", receivedAt: new Date("2026-12-04T09:00:00Z") });
    await insertLead(t.db, { contactId: c, source: "meta_lead_ads", sourceRef: "test-lead", receivedAt: new Date("2026-12-04T09:00:00Z") });
    const { d } = deps(() => ({ ok: false, rejected: "Invalid lead_id" }));
    expect(await runCrmConversions(d)).toEqual({ status: "ok", sent: 0, rejected: 1, ignored: 1 });
    const [row] = await t.db.select().from(capiEvents).where(eq(capiEvents.leadId, lead.id));
    expect(row).toMatchObject({ stage: "recu", sentAt: null, response: { rejet: "Invalid lead_id" } });
    expect((await runCrmConversions(deps().d)).status).toBe("ok");
  });

  it("simulation, agent arrêté, pixel ou jeton absent : rien n'est envoyé ni noté", async () => {
    const c = (await insertContact(t.db)).id;
    await insertLead(t.db, { contactId: c, source: "meta_lead_ads", sourceRef: "222222222222222", receivedAt: new Date("2026-12-04T09:00:00Z") });
    await setAgent(true, true);
    expect(await runCrmConversions(deps().d)).toEqual({ status: "simulation" });
    await setAgent(false, false);
    expect(await runCrmConversions(deps().d)).toEqual({ status: "arrete" });
    await setAgent(true, false);
    expect(await runCrmConversions(deps(undefined, { capiConfigured: false }).d)).toEqual({ status: "non_configure" });
    const pub = await getSetting(t.db, "publicite");
    await setSetting(t.db, "publicite", { ...pub, pixelId: "" }, null);
    expect(await runCrmConversions(deps().d)).toEqual({ status: "non_configure" });
    expect(await t.db.select().from(capiEvents)).toEqual([]);
  });

  it("jeton refusé : arrêt, une ligne rouge et un message par jour ; erreur passagère relancée", async () => {
    const c = (await insertContact(t.db)).id;
    await insertLead(t.db, { contactId: c, source: "meta_lead_ads", sourceRef: "333333333333333", receivedAt: new Date("2026-12-04T09:00:00Z") });
    const denied = () => new MetaPermissionError("Envoi des étapes du CRM refusé par Meta (code 190)", { httpStatus: 400, code: 190, subcode: null, fbtraceId: null });
    expect(await runCrmConversions(deps(denied).d)).toMatchObject({ status: "erreur_acces" });
    expect(await runCrmConversions(deps(denied).d)).toMatchObject({ status: "erreur_acces" });
    expect(telegram.sent).toHaveLength(1);
    expect(await t.db.select().from(agentRuns).where(eq(agentRuns.status, "erreur"))).toHaveLength(1);
    expect(await t.db.select().from(capiEvents)).toEqual([]);
    await expect(runCrmConversions(deps(() => new Error("réseau")).d)).rejects.toThrow("réseau");
  });
});
