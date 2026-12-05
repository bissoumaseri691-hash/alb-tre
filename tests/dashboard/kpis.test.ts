/**
 * Indicateurs (étape 6b) : agrégation SQL par mois de réception (fuseau de Paris) et par
 * source, médianes exactes pour chaque total, délais de première réponse.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { contacts, leads, quotes, settings } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import {
  cellKey,
  emptyKpiRow,
  formatMonthKey,
  kpiPeriod,
  loadKpiReport,
  monthRow,
  parseKpiSource,
  periodRow,
  toKpiRow,
} from "@/lib/dashboard/kpis";
import type { LeadSource, LeadStatus, RejectionReason } from "@/lib/domain";
import { getSetting, seedDefaultSettings, setSetting } from "@/lib/settings";

let t: TestDb;
let contactId: string;

/** 15 décembre 2026, midi à Paris : période = juillet à décembre 2026. */
const NOW = new Date("2026-12-15T11:00:00.000Z");

type LeadInput = {
  source?: LeadSource;
  receivedAt: string;
  status?: LeadStatus;
  rejectionReason?: RejectionReason;
  qualified?: boolean;
  complementRequested?: boolean;
  /** Délai de première réponse, en secondes. */
  responseSeconds?: number;
};

async function addLead(input: LeadInput): Promise<string> {
  const receivedAt = new Date(input.receivedAt);
  const [row] = await t.db.insert(leads).values({
    contactId,
    source: input.source ?? "site",
    sourceRef: randomUUID(),
    status: input.status ?? "nouveau",
    rejectionReason: input.rejectionReason ?? null,
    receivedAt,
    qualifiedAt: input.qualified ? new Date(receivedAt.getTime() + 3_600_000) : null,
    complementRequestedAt: input.complementRequested ? new Date(receivedAt.getTime() + 60_000) : null,
    firstResponseAt: input.responseSeconds === undefined ? null : new Date(receivedAt.getTime() + input.responseSeconds * 1000),
  }).returning({ id: leads.id });
  return row.id;
}

/** Devis d'une demande : numéroté (validé) ou brouillon ; montant final facultatif. */
async function addQuote(leadId: string, version: number, values: { number?: string | null; totalHtCents: number; finalHtCents?: number | null }) {
  await t.db.insert(quotes).values({
    leadId,
    version,
    number: values.number ?? null,
    inputs: {},
    totalHtCents: values.totalHtCents,
    finalHtCents: values.finalHtCents ?? null,
    status: values.number ? "valide" : "brouillon",
  });
}

beforeAll(async () => {
  t = await createTestDb();
  const [c] = await t.db.insert(contacts).values({ firstName: "Test" }).returning({ id: contacts.id });
  contactId = c.id;
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  await t.db.delete(quotes);
  await t.db.delete(leads);
  await t.db.delete(settings);
  await seedDefaultSettings(t.db);
});

describe("fonctions pures", () => {
  it("période : six mois civils à Paris, passage d'année et heure d'hiver", () => {
    const p = kpiPeriod(NOW, "Europe/Paris");
    expect(p.months).toEqual(["2026-12", "2026-11", "2026-10", "2026-09", "2026-08", "2026-07"]);
    // 1er juillet 00 h à Paris (heure d'été, UTC+2) ; 1er janvier 00 h (heure d'hiver, UTC+1).
    expect(p.from.toISOString()).toBe("2026-06-30T22:00:00.000Z");
    expect(p.to.toISOString()).toBe("2026-12-31T23:00:00.000Z");

    const feb = kpiPeriod(new Date("2027-02-01T00:30:00.000Z"), "Europe/Paris", 3);
    expect(feb.months).toEqual(["2027-02", "2027-01", "2026-12"]);
    // 31 janvier 23 h 30 UTC = 1er février 00 h 30 à Paris : février compte.
    const edge = kpiPeriod(new Date("2027-01-31T23:30:00.000Z"), "Europe/Paris", 1);
    expect(edge.months).toEqual(["2027-02"]);
  });

  it("ligne vide, taux et parts", () => {
    expect(emptyKpiRow()).toMatchObject({ received: 0, qualificationRate: null, underTargetShare: null, medianResponseSeconds: null });
    const row = toKpiRow({
      received: "4",
      qualified: "1",
      toComplete: 2,
      rejected: 1,
      responded: 2,
      avgDelay: "150.5",
      medianDelay: 150.5,
      underTarget: 1,
      r_hors_zone: 1,
      r_hors_service: 0,
      r_candidature: 0,
      r_demarchage: 0,
      r_spam: 0,
      r_doublon: 0,
      quoted: "2",
      signed: 1,
      lost: 0,
      signedHt: "45000",
      signedQuoted: 1,
    });
    expect(row).toMatchObject({ received: 4, qualificationRate: 0.25, avgResponseSeconds: 150.5, underTargetShare: 0.5 });
    expect(row).toMatchObject({ quoted: 2, signed: 1, signedHtCents: 45_000, signatureRate: 0.5 });
    expect(row.rejectedByReason.hors_zone).toBe(1);
  });

  it("libellé du mois", () => {
    expect(formatMonthKey("2026-12")).toBe("décembre 2026");
    expect(formatMonthKey("2027-01")).toBe("janvier 2027");
    expect(formatMonthKey("pas-un-mois")).toBe("pas-un-mois");
  });

  it("filtre de source : valeur inconnue = toutes", () => {
    expect(parseKpiSource("site")).toBe("site");
    expect(parseKpiSource(["meta_lead_ads", "site"])).toBe("meta_lead_ads");
    expect(parseKpiSource("inconnue")).toBeNull();
    expect(parseKpiSource(undefined)).toBeNull();
  });
});

describe("agrégation SQL", () => {
  it("aucune demande : total à zéro, aucune source", async () => {
    const report = await loadKpiReport(t.db, NOW);
    expect(report.sources).toEqual([]);
    expect(report.total).toEqual(emptyKpiRow());
    expect(monthRow(report, "2026-12", null)).toEqual(emptyKpiRow());
  });

  it("mois de réception à l'heure de Paris, hors période exclue", async () => {
    await addLead({ receivedAt: "2026-11-30T23:30:00.000Z" }); // 1er décembre 00 h 30 à Paris
    await addLead({ receivedAt: "2026-11-30T22:30:00.000Z" }); // 30 novembre 23 h 30 à Paris
    await addLead({ receivedAt: "2026-06-30T21:59:00.000Z" }); // 30 juin : hors période
    await addLead({ receivedAt: "2027-01-05T10:00:00.000Z" }); // futur : hors période
    const report = await loadKpiReport(t.db, NOW);
    expect(monthRow(report, "2026-12", null).received).toBe(1);
    expect(monthRow(report, "2026-11", null).received).toBe(1);
    expect(report.total.received).toBe(2);
  });

  it("cases, totaux par mois, par source et généraux ; médianes exactes à chaque niveau", async () => {
    // Novembre, Meta : qualifiée (réponse 60 s), à compléter (réponse 120 s), rejet hors zone (réponse 600 s).
    await addLead({ source: "meta_lead_ads", receivedAt: "2026-11-03T09:00:00.000Z", status: "qualifie", qualified: true, responseSeconds: 60 });
    await addLead({ source: "meta_lead_ads", receivedAt: "2026-11-04T09:00:00.000Z", status: "a_completer", complementRequested: true, responseSeconds: 120 });
    await addLead({ source: "meta_lead_ads", receivedAt: "2026-11-05T09:00:00.000Z", status: "rejete", rejectionReason: "hors_zone", responseSeconds: 600 });
    // Novembre, site : qualifiée après complément (réponse 30 s) ; spam sans réponse.
    await addLead({ source: "site", receivedAt: "2026-11-06T09:00:00.000Z", status: "devis_a_valider", qualified: true, complementRequested: true, responseSeconds: 30 });
    await addLead({ source: "site", receivedAt: "2026-11-07T09:00:00.000Z", status: "rejete", rejectionReason: "spam" });
    // Décembre, site : remise « à compléter » à la main (sans demande de complément), réponse 1 000 s.
    await addLead({ source: "site", receivedAt: "2026-12-02T09:00:00.000Z", status: "a_completer", responseSeconds: 1000 });

    const r = await loadKpiReport(t.db, NOW);
    expect(r.sources).toEqual(["meta_lead_ads", "site"]);

    const novMeta = r.cells[cellKey("2026-11", "meta_lead_ads")];
    expect(novMeta).toMatchObject({ received: 3, qualified: 1, toComplete: 1, rejected: 1, responded: 3, medianResponseSeconds: 120, avgResponseSeconds: 260 });
    expect(novMeta.underTargetShare).toBeCloseTo(2 / 3);
    expect(novMeta.qualificationRate).toBeCloseTo(1 / 3);
    expect(novMeta.rejectedByReason).toMatchObject({ hors_zone: 1, spam: 0 });

    const nov = monthRow(r, "2026-11", null);
    expect(nov).toMatchObject({ received: 5, qualified: 2, toComplete: 2, rejected: 2, responded: 4, medianResponseSeconds: 90 });
    expect(nov.rejectedByReason).toMatchObject({ hors_zone: 1, spam: 1 });

    const site = periodRow(r, "site");
    expect(site).toMatchObject({ received: 3, qualified: 1, toComplete: 2, responded: 2, medianResponseSeconds: 515 });
    expect(site.underTargetShare).toBe(0.5);

    expect(r.total).toMatchObject({ received: 6, qualified: 2, toComplete: 3, rejected: 2, responded: 5, medianResponseSeconds: 120 });
    expect(r.total.underTargetShare).toBeCloseTo(3 / 5);
    expect(r.total.avgResponseSeconds).toBeCloseTo((60 + 120 + 600 + 30 + 1000) / 5);

    // Mois sans demande pour une source : ligne vide, pas d'erreur.
    expect(monthRow(r, "2026-12", "meta_lead_ads")).toEqual(emptyKpiRow());
    expect(periodRow(r, "partenaire")).toEqual(emptyKpiRow());
  });

  it("devis, signées, perdues et chiffre d'affaires : dernier devis numéroté, montant final sinon total", async () => {
    // Signée : v1 numérotée 500 €, v2 numérotée modifiée à 450 € → 450 €.
    const a = await addLead({ source: "site", receivedAt: "2026-11-03T09:00:00.000Z", status: "signe" });
    await addQuote(a, 1, { number: "D2026-0001", totalHtCents: 50_000 });
    await addQuote(a, 2, { number: "D2026-0002", totalHtCents: 50_000, finalHtCents: 45_000 });
    // Signée sans montant final : total HT ; un brouillon plus récent n'est pas compté.
    const b = await addLead({ source: "meta_lead_ads", receivedAt: "2026-11-04T09:00:00.000Z", status: "signe" });
    await addQuote(b, 1, { number: "D2026-0003", totalHtCents: 30_000 });
    await addQuote(b, 2, { totalHtCents: 99_900 });
    // Perdue avec devis ; devis seulement en brouillon (pas compté) ; signée sans devis (pas de montant).
    const c = await addLead({ source: "site", receivedAt: "2026-12-01T09:00:00.000Z", status: "perdu" });
    await addQuote(c, 1, { number: "D2026-0004", totalHtCents: 20_000 });
    const d = await addLead({ source: "site", receivedAt: "2026-12-02T09:00:00.000Z", status: "devis_a_valider" });
    await addQuote(d, 1, { totalHtCents: 10_000 });
    await addLead({ source: "site", receivedAt: "2026-12-03T09:00:00.000Z", status: "signe" });

    const r = await loadKpiReport(t.db, NOW);
    expect(r.total).toMatchObject({ quoted: 3, signed: 3, lost: 1, signedHtCents: 75_000 });
    expect(r.total.signatureRate).toBeCloseTo(2 / 3);
    expect(monthRow(r, "2026-11", null)).toMatchObject({ quoted: 2, signed: 2, signedHtCents: 75_000, signatureRate: 1 });
    // Signée sans devis : comptée dans « signées », pas dans le taux de signature des devis.
    expect(monthRow(r, "2026-12", null)).toMatchObject({ quoted: 1, signed: 1, lost: 1, signedHtCents: 0, signatureRate: 0 });
    expect(periodRow(r, "meta_lead_ads")).toMatchObject({ quoted: 1, signed: 1, signedHtCents: 30_000 });
    expect(periodRow(r, "site")).toMatchObject({ quoted: 2, signed: 2, signedHtCents: 45_000 });
  });

  it("réponse datée avant la réception (horloges décalées) : délai compté zéro, pas négatif", async () => {
    await addLead({ receivedAt: "2026-12-01T09:00:00.000Z", responseSeconds: -30 });
    const r = await loadKpiReport(t.db, NOW);
    expect(r.total).toMatchObject({ responded: 1, medianResponseSeconds: 0, underTargetShare: 1 });
  });

  it("fuseau des réglages respecté", async () => {
    const horaires = await getSetting(t.db, "horaires");
    await setSetting(t.db, "horaires", { ...horaires, fuseau: "America/New_York" }, null);
    // 1er décembre 03 h UTC = 30 novembre 22 h à New York.
    await addLead({ receivedAt: "2026-12-01T03:00:00.000Z" });
    const r = await loadKpiReport(t.db, NOW);
    expect(r.timeZone).toBe("America/New_York");
    expect(monthRow(r, "2026-11", null).received).toBe(1);
    expect(monthRow(r, "2026-12", null).received).toBe(0);
  });
});
