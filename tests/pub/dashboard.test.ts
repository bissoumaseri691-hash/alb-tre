/**
 * Phase 4a — écran Publicité et Réglages > Publicité : croisement des résultats Meta avec le CRM
 * par pub, coûts par lead qualifié, devis et signé ; enregistrement des réglages (propriétaire).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { adSnapshots, agentRuns, contacts, quotes, users } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { storeAdSnapshots } from "@/agents/pub/monitor";
import { costPer, loadAdsOverview } from "@/lib/dashboard/ads";
import { saveAdsSettings } from "@/lib/dashboard/ads-settings";
import { loadAdSpendByMonth } from "@/lib/dashboard/kpis";
import { insertContact, insertLead, insertUser } from "@/lib/crm/test-fixtures";
import { getSetting, seedDefaultSettings } from "@/lib/settings";

const NOW = new Date("2026-12-05T10:00:00Z");
let t: TestDb;

function form(values: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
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
});

describe("écran Publicité", () => {
  it("résultats par pub croisés avec le CRM ; coûts par qualifié, devis, signé", async () => {
    const base = { campaignId: "c1", campaignName: "Vitres", adsetId: "s1", adsetName: "Melun", impressions: 1000, clicks: 10, currency: "EUR" };
    await storeAdSnapshots(t.db, [
      { ...base, date: "2026-12-01", adId: "a1", adName: "Avant/après", spendCents: 6_000, leads: 3 },
      { ...base, date: "2026-12-02", adId: "a1", adName: "Avant/après", spendCents: 4_000, leads: 2 },
      { ...base, date: "2026-12-02", adId: "a2", adName: "Prix", spendCents: 2_000, leads: 0 },
      { ...base, date: "2026-10-01", adId: "a3", adName: "Ancienne", spendCents: 9_999, leads: 9 }, // hors des 30 jours
    ]);
    const c = (await insertContact(t.db)).id;
    const received = new Date("2026-12-02T09:00:00Z");
    await insertLead(t.db, { contactId: c, source: "meta_lead_ads", adId: "a1", receivedAt: received, qualifiedAt: received });
    const signed = await insertLead(t.db, { contactId: c, source: "meta_lead_ads", adId: "a1", receivedAt: received, qualifiedAt: received, status: "signe" });
    await t.db.insert(quotes).values({ leadId: signed.id, version: 1, number: "D2026-0001", inputs: {}, status: "valide" });
    await insertLead(t.db, { contactId: c, source: "site", adId: "a1", receivedAt: received }); // pas Meta : ignoré

    const o = await loadAdsOverview(t.db, { now: NOW, tokenConfigured: false });
    expect(o.from).toBe("2026-11-06");
    expect(o.to).toBe("2026-12-05");
    expect(o.configured).toEqual({ account: false, token: false });
    expect(o.lines.map((l) => [l.adId, l.spendCents, l.metaLeads, l.crmLeads, l.qualified, l.quoted, l.signed])).toEqual([
      ["a1", 10_000, 5, 2, 2, 1, 1],
      ["a2", 2_000, 0, 0, 0, 0, 0],
    ]);
    expect(o.totals).toMatchObject({ spendCents: 12_000, qualified: 2, signed: 1 });
    expect(costPer(o.totals.spendCents, o.totals.signed)).toBe(12_000);
    expect(costPer(100, 0)).toBeNull();

    expect(await loadAdSpendByMonth(t.db, ["2026-12", "2026-11", "2026-10"])).toEqual({ "2026-12": 12_000, "2026-11": 0, "2026-10": 9_999 });
  });
});

describe("Réglages > Publicité", () => {
  it("enregistre (préfixe act_ retiré, euros en centimes) ; refuse l'illisible et l'employé", async () => {
    const owner = await insertUser(t.db, { role: "proprietaire" });
    const employee = await insertUser(t.db, { role: "employe" });
    const ok = await saveAdsSettings(
      t.db,
      owner,
      form({ compteId: "act_1234567890", plafondJour: "25", seuilDepenseJour: "35,50", seuilCoutParDevis: "90", minLeadsAvantCoupure: "8", heureRapport: "8", pixelId: "987654321" }),
    );
    expect(ok.ok).toBe(true);
    expect(await getSetting(t.db, "publicite")).toEqual({
      compteId: "1234567890",
      plafondJourCents: 2_500,
      seuilDepenseJourCents: 3_550,
      seuilCoutParDevisCents: 9_000,
      minLeadsAvantCoupure: 8,
      heureRapport: 8,
      pixelId: "987654321",
      // Case non cochée : écriture chez Meta coupée (phase 4d).
      ecritureMeta: false,
    });
    await saveAdsSettings(t.db, owner, form({ compteId: "1234567890", plafondJour: "25", seuilDepenseJour: "35,50", seuilCoutParDevis: "90", minLeadsAvantCoupure: "8", heureRapport: "8", pixelId: "", ecritureMeta: "on" }));
    expect((await getSetting(t.db, "publicite")).ecritureMeta).toBe(true);
    const bad = { compteId: "123", plafondJour: "25", seuilDepenseJour: "35", seuilCoutParDevis: "90", minLeadsAvantCoupure: "8", heureRapport: "8" };
    expect((await saveAdsSettings(t.db, owner, form({ ...bad, compteId: "mon compte" }))).ok).toBe(false);
    expect((await saveAdsSettings(t.db, owner, form({ ...bad, plafondJour: "beaucoup" }))).ok).toBe(false);
    expect((await saveAdsSettings(t.db, owner, form({ ...bad, heureRapport: "25" }))).ok).toBe(false);
    expect((await saveAdsSettings(t.db, owner, form({ ...bad, pixelId: "pixel" }))).ok).toBe(false);
    expect((await saveAdsSettings(t.db, employee, form(bad))).ok).toBe(false);
    expect((await getSetting(t.db, "publicite")).compteId).toBe("1234567890");
  });
});
