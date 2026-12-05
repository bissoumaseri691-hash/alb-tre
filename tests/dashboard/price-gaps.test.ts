/**
 * Phase 6 — rapport mensuel des écarts de prix : devis validés du mois (fuseau de Paris), écarts
 * signés, regroupement par service, motifs de perte, propositions calculées par le code, envoi
 * Telegram le 1er du mois.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { contacts, quotes, users } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { handlePriceGapReport } from "@/inngest/price-gaps";
import type { StepTools } from "@/inngest/steps";
import { insertContact, insertLead, insertUser } from "@/lib/crm/test-fixtures";
import {
  buildProposals,
  loadPriceGapReport,
  monthBounds,
  parseMonthKey,
  previousMonthKey,
  signedDeviationBp,
} from "@/lib/dashboard/price-gaps";
import { proposalText, signedPercent } from "@/lib/dashboard/price-gaps-view";
import type { LossReason } from "@/lib/domain";
import { createFakeTelegramClient } from "@/lib/notify";
import { seedDefaultSettings } from "@/lib/settings";

let t: TestDb;
let contactId: string;
let quoteCounter = 0;

beforeAll(async () => {
  t = await createTestDb();
  await seedDefaultSettings(t.db);
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  for (const table of [contacts, users]) await t.db.delete(table);
  contactId = (await insertContact(t.db)).id;
});

async function validated(service: string, computed: number | null, final: number | null, validatedAt: string, extra: Partial<typeof quotes.$inferInsert> = {}) {
  const lead = await insertLead(t.db, { contactId, service, status: "devis_valide" });
  quoteCounter += 1;
  await t.db.insert(quotes).values({
    leadId: lead.id,
    version: 1,
    number: `D2026-${String(quoteCounter).padStart(4, "0")}`,
    inputs: {},
    totalHtCents: final ?? computed,
    computedHtCents: computed,
    finalHtCents: final,
    validatedAt: new Date(validatedAt),
    status: "valide",
    ...extra,
  });
}

async function lost(reason: LossReason, closedAt: string) {
  await insertLead(t.db, { contactId, status: "perdu", lossReason: reason, closedAt: new Date(closedAt) });
}

describe("calculs", () => {
  it("écart signé, mois précédent, bornes du mois à Paris, mois lu dans l'URL", () => {
    expect(signedDeviationBp(10_000, 11_500)).toBe(1_500);
    expect(signedDeviationBp(30_000, 27_000)).toBe(-1_000);
    expect(signedDeviationBp(0, 0)).toBe(0);
    expect(previousMonthKey(new Date("2026-12-01T07:00:00Z"), "Europe/Paris")).toBe("2026-11");
    expect(previousMonthKey(new Date("2027-01-01T07:00:00Z"), "Europe/Paris")).toBe("2026-12");
    // 31 décembre 23 h 30 UTC = 1er janvier à Paris.
    expect(previousMonthKey(new Date("2026-12-31T23:30:00Z"), "Europe/Paris")).toBe("2026-12");
    expect(monthBounds("2026-11", "Europe/Paris")).toEqual({ from: new Date("2026-10-31T23:00:00Z"), to: new Date("2026-11-30T23:00:00Z") });
    expect(parseMonthKey("2026-11")).toBe("2026-11");
    expect(parseMonthKey(["2026-13"])).toBeNull();
    expect(parseMonthKey("../../x")).toBeNull();
    expect(signedPercent(1_250)).toBe("+12,5 %");
    expect(signedPercent(-300)).toBe("−3 %");
  });

  it("propositions : seulement à partir de 3 devis et 5 % d'écart médian ; pertes « prix » ≥ 40 %", () => {
    const noLoss = { total: 0, byReason: { prix: 0, delai: 0, injoignable: 0, concurrent: 0, sans_reponse: 0, autre: 0 } };
    expect(buildProposals([{ service: "vitres", count: 2, modified: 2, up: 2, down: 0, medianDeviationBp: 2_000 }], noLoss)).toEqual([]);
    expect(buildProposals([{ service: "vitres", count: 5, modified: 1, up: 1, down: 0, medianDeviationBp: 0 }], noLoss)).toEqual([]);
    const down = buildProposals([{ service: "vitres", count: 4, modified: 3, up: 0, down: 3, medianDeviationBp: -800 }], noLoss);
    expect(down).toEqual([{ kind: "service", service: "vitres", direction: "baisse", count: 4, sameDirection: 3, medianDeviationBp: -800 }]);
    expect(proposalText(down[0])).toBe(
      "« Lavage de vitres (logement) » : 3 devis sur 4 modifiés à la baisse (écart médian −8 %). Envisagez de baisser les prix de ce service d'environ 8 %.",
    );
    const losses = { total: 10, byReason: { ...noLoss.byReason, prix: 3, delai: 7 } };
    expect(buildProposals([], losses)).toEqual([]);
    expect(buildProposals([], { total: 6, byReason: { ...noLoss.byReason, prix: 3, delai: 3 } })).toEqual([{ kind: "pertes_prix", lost: 6, priceLosses: 3 }]);
  });
});

describe("rapport du mois", () => {
  it("devis validés du mois seulement ; totaux, par service, pertes et propositions", async () => {
    await validated("vitres", 10_000, 11_500, "2026-11-03T10:00:00Z", { modificationReason: "Accès difficile" });
    await validated("vitres", 20_000, 22_000, "2026-11-10T10:00:00Z");
    await validated("vitres", 15_000, 15_000, "2026-11-20T10:00:00Z", { belowCost: true });
    await validated("vitres_professionnels", 30_000, 27_000, "2026-11-30T22:30:00Z", { modificationReason: "Client fidèle" }); // 23 h 30 à Paris
    await validated("vitres", 10_000, 50_000, "2026-11-30T23:30:00Z"); // 1er décembre à Paris : exclu
    await validated("vitres", 10_000, 50_000, "2026-10-15T10:00:00Z"); // octobre : exclu
    await validated("vitres", null, null, "2026-11-12T10:00:00Z"); // visite (pas de montant calculé) : exclu
    for (const reason of ["prix", "prix", "prix", "delai"] as const) await lost(reason, "2026-11-15T10:00:00Z");
    await lost("prix", "2026-12-02T10:00:00Z");

    const r = await loadPriceGapReport(t.db, "2026-11");
    expect(r.quotes.map((q) => [q.service, q.deviationBp, q.modified])).toEqual([
      ["vitres", 1_500, true],
      ["vitres", 1_000, true],
      ["vitres", 0, false],
      ["vitres_professionnels", -1_000, true],
    ]);
    expect(r.totals).toEqual({ count: 4, modified: 3, belowCost: 1, computedHtCents: 75_000, finalHtCents: 75_500, meanAbsDeviationBp: 875 });
    expect(r.byService).toEqual([
      { service: "vitres", count: 3, modified: 2, up: 2, down: 0, medianDeviationBp: 1_000 },
      { service: "vitres_professionnels", count: 1, modified: 1, up: 0, down: 1, medianDeviationBp: -1_000 },
    ]);
    expect(r.losses.total).toBe(4);
    expect(r.losses.byReason).toMatchObject({ prix: 3, delai: 1 });
    expect(r.proposals).toEqual([
      { kind: "service", service: "vitres", direction: "hausse", count: 3, sameDirection: 2, medianDeviationBp: 1_000 },
      { kind: "pertes_prix", lost: 4, priceLosses: 3 },
    ]);
  });

  it("envoi du 1er : un message avec le nombre et le lien du mois ; rien pour un mois vide", async () => {
    await insertUser(t.db, { role: "proprietaire", telegramChatId: "42" });
    const telegram = createFakeTelegramClient();
    const step: StepTools = { run: async (_id, fn) => fn(), sleepUntil: async () => {}, sendEvent: async () => {} };
    const deps = { db: t.db, telegram, appUrl: "https://app.exemple.fr", now: () => new Date("2026-12-01T07:00:00Z") };

    expect(await handlePriceGapReport({ step, deps })).toMatchObject({ month: "2026-11", quotes: 0, notified: false });
    expect(telegram.sent).toEqual([]);

    await validated("vitres", 10_000, 12_000, "2026-11-03T10:00:00Z");
    expect(await handlePriceGapReport({ step, deps })).toMatchObject({ month: "2026-11", quotes: 1, modified: 1, notified: true });
    expect(telegram.sent).toHaveLength(1);
    expect(telegram.sent[0].text).toContain("Nombre : 1");
    expect(telegram.sent[0].text).toContain("https://app.exemple.fr/indicateurs/ecarts?mois=2026-11");
  });
});
