/**
 * Phase 4a — agent 4 en lecture : résultats copiés sans doublon, alertes une seule fois
 * (dépense, coût par lead, pub refusée), rapport quotidien en 5 chiffres croisés avec le CRM,
 * interrupteur et réglages respectés, accès refusé signalé une fois par jour.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { adSnapshots, agentRuns, contacts, users } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { addDays, dailyAdReport, localDate, runAdsMonitor, storeAdSnapshots, type PubDeps } from "@/agents/pub/monitor";
import { insertContact, insertLead, insertUser } from "@/lib/crm/test-fixtures";
import { createFakeMetaAdsClient, type AdInsightRow, type AdStatus } from "@/lib/meta/ads";
import { MetaPermissionError } from "@/lib/meta/graph";
import { createFakeTelegramClient, type FakeTelegramClient } from "@/lib/notify";
import { getSetting, seedDefaultSettings, setSetting } from "@/lib/settings";

/** 5 décembre 2026, 9 h 30 à Paris. */
const NOW = new Date("2026-12-05T08:30:00Z");
let t: TestDb;
let telegram: FakeTelegramClient;

function row(date: string, adId: string, spendCents: number, leads: number, extra: Partial<AdInsightRow> = {}): AdInsightRow {
  return { date, adId, campaignId: "c1", campaignName: "Vitres", adsetId: "s1", adsetName: "Melun", adName: `Pub ${adId}`, spendCents, impressions: 1000, clicks: 20, leads, currency: "EUR", ...extra };
}

function deps(data: { insights?: AdInsightRow[]; ads?: AdStatus[]; fail?: Error } = {}, overrides: Partial<PubDeps> = {}): PubDeps {
  return {
    db: t.db,
    ads: createFakeMetaAdsClient(data),
    adsConfigured: true,
    telegram,
    appUrl: "https://app.exemple.fr",
    now: () => NOW,
    reportError: () => {},
    ...overrides,
  };
}

async function setAgent(actif: boolean) {
  const agents = await getSetting(t.db, "agents");
  await setSetting(t.db, "agents", { ...agents, agents: { ...agents.agents, pub: { actif, simulation: true, critique: false } } }, null);
}

beforeAll(async () => {
  t = await createTestDb();
  await seedDefaultSettings(t.db);
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  for (const table of [adSnapshots, agentRuns, contacts, users]) await t.db.delete(table);
  await insertUser(t.db, { role: "proprietaire", telegramChatId: "42" });
  telegram = createFakeTelegramClient();
  await setAgent(true);
  const pub = await getSetting(t.db, "publicite");
  await setSetting(t.db, "publicite", { ...pub, compteId: "123", seuilDepenseJourCents: 4_000, heureRapport: 7 }, null);
});

describe("dates", () => {
  it("jour local et calcul de jours", () => {
    expect(localDate(new Date("2026-12-04T23:30:00Z"), "Europe/Paris")).toBe("2026-12-05");
    expect(addDays("2026-12-01", -1)).toBe("2026-11-30");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
  });
});

describe("agent 4 : lecture", () => {
  it("copie, alertes, rapport ; rien n'est envoyé deux fois", async () => {
    // Les 7 jours précédents : 10 € et 1 lead par jour (moyenne : 10 € le lead), déjà copiés.
    await storeAdSnapshots(t.db, Array.from({ length: 7 }, (_, i) => row(addDays("2026-12-04", -i), "a1", 1_000, 1)));
    // CRM : hier, 2 leads Meta dont 1 qualifié ; 1 signé hier ; 1 lead du site (ignoré).
    const c = (await insertContact(t.db)).id;
    await insertLead(t.db, { contactId: c, source: "meta_lead_ads", receivedAt: new Date("2026-12-04T09:00:00Z"), qualifiedAt: new Date("2026-12-04T10:00:00Z") });
    await insertLead(t.db, { contactId: c, source: "meta_lead_ads", receivedAt: new Date("2026-12-04T22:30:00Z") }); // 23 h 30 à Paris
    await insertLead(t.db, { contactId: c, source: "meta_lead_ads", receivedAt: new Date("2026-11-20T09:00:00Z"), status: "signe", closedAt: new Date("2026-12-04T15:00:00Z") });
    await insertLead(t.db, { contactId: c, source: "site", receivedAt: new Date("2026-12-04T09:00:00Z"), status: "signe", closedAt: new Date("2026-12-04T15:00:00Z") });

    const data = {
      // Aujourd'hui : 50 € pour 1 lead (> 40 € de seuil ; 5 × la moyenne). Hier relu à l'identique.
      insights: [row("2026-12-04", "a1", 1_000, 1), row("2026-12-05", "a1", 3_000, 1), row("2026-12-05", "a2", 2_000, 0)],
      ads: [
        { id: "a1", name: "Pub a1", effectiveStatus: "ACTIVE", reasons: [] },
        { id: "a2", name: "Pub a2", effectiveStatus: "DISAPPROVED", reasons: ["Promesse non vérifiable"] },
      ],
    };
    const first = await runAdsMonitor(deps(data));
    expect(first).toEqual({ status: "ok", snapshots: 3, alerts: 3, report: true });
    expect(await t.db.select().from(adSnapshots)).toHaveLength(9);

    const texts = telegram.sent.map((m) => m.text);
    expect(texts).toHaveLength(4);
    expect(texts[0]).toContain("dépense du jour au-dessus du seuil");
    expect(texts[0]).toMatch(/Montant : 50,00\s€/u);
    expect(texts[1]).toContain("coût par lead du jour");
    expect(texts[2]).toContain("pub refusée");
    expect(texts[2]).toContain("Nombre : 1");
    expect(texts[3]).toContain("résultats d'hier");
    expect(texts[3]).toMatch(/Dépense : 10,00\s€/u);
    expect(texts[3]).toContain("Leads : 2");
    expect(texts[3]).toContain("Qualifiés : 1");
    expect(texts[3]).toContain("Signés : 1");
    // 30 jours : 7 × 10 € pour 1 signé Meta (le signé du site ne compte pas).
    expect(texts[3]).toMatch(/Coût par signé \(30 jours\) : 70,00\s€/u);
    expect(texts[3]).toContain("https://app.exemple.fr/publicite");
    expect(texts.join("\n")).not.toContain("Promesse");

    const second = await runAdsMonitor(deps(data));
    expect(second).toEqual({ status: "ok", snapshots: 3, alerts: 0, report: false });
    expect(telegram.sent).toHaveLength(4);
    expect(await t.db.select().from(adSnapshots)).toHaveLength(9);

    // Une nouvelle pub refusée : nouvelle alerte.
    await runAdsMonitor(deps({ ...data, ads: [...data.ads, { id: "a3", name: "Pub a3", effectiveStatus: "WITH_ISSUES", reasons: [] }] }));
    expect(telegram.sent).toHaveLength(5);
    expect(telegram.sent[4].text).toContain("Nombre : 2");
  });

  it("rapport : pas avant l'heure réglée ; sans signature, le coût par signé l'indique", async () => {
    const early = await runAdsMonitor(deps({ insights: [row("2026-12-04", "a1", 500, 1)] }, { now: () => new Date("2026-12-05T04:30:00Z") }));
    expect(early).toMatchObject({ status: "ok", report: false });
    expect(await dailyAdReport(t.db, "2026-12-04", "Europe/Paris")).toEqual({ depenseCents: 500, leads: 0, qualifies: 0, signes: 0, coutParSigneCents: null });
    await runAdsMonitor(deps({ insights: [row("2026-12-04", "a1", 500, 1)] }));
    expect(telegram.sent.at(-1)?.text).toContain("pas encore de signature");
  });

  it("agent arrêté, compte non réglé, jeton absent : rien n'est lu", async () => {
    await setAgent(false);
    const off = deps({ insights: [row("2026-12-04", "a1", 500, 1)] });
    expect(await runAdsMonitor(off)).toEqual({ status: "arrete" });
    expect((off.ads as ReturnType<typeof createFakeMetaAdsClient>).calls).toEqual([]);

    await setAgent(true);
    expect(await runAdsMonitor(deps({}, { adsConfigured: false }))).toEqual({ status: "non_configure" });
    const pub = await getSetting(t.db, "publicite");
    await setSetting(t.db, "publicite", { ...pub, compteId: "" }, null);
    expect(await runAdsMonitor(deps())).toEqual({ status: "non_configure" });
    expect(telegram.sent).toEqual([]);
  });

  it("accès refusé ou compte hors euros : une ligne rouge et un message par jour, rien d'écrit", async () => {
    const fail = new MetaPermissionError("Lecture des résultats publicitaires refusée par Meta (HTTP 400, code 190)", { httpStatus: 400, code: 190, subcode: null, fbtraceId: null });
    expect(await runAdsMonitor(deps({ fail }))).toMatchObject({ status: "erreur_acces" });
    expect(await runAdsMonitor(deps({ fail }))).toMatchObject({ status: "erreur_acces" });
    expect(telegram.sent).toHaveLength(1);
    expect(telegram.sent[0].text).toContain("Erreur d'un agent");
    const errors = await t.db.select().from(agentRuns).where(eq(agentRuns.status, "erreur"));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ agent: "pub", step: "erreur" });

    await t.db.delete(agentRuns);
    expect(await runAdsMonitor(deps({ insights: [row("2026-12-04", "a1", 500, 1, { currency: "USD" })] }))).toMatchObject({
      status: "erreur_acces",
      message: expect.stringContaining("USD"),
    });
    expect(await t.db.select().from(adSnapshots)).toEqual([]);
  });

  it("erreur passagère : relancée pour qu'Inngest réessaie", async () => {
    await expect(runAdsMonitor(deps({ fail: new Error("réseau") }))).rejects.toThrow("réseau");
  });
});
