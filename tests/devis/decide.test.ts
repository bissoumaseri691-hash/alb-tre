/**
 * Phase 2c — décision humaine sur un pré-devis : valider (numéro continu), modifier ligne par ligne
 * (motif au-delà de 10 %), refuser. Base PGlite, pré-devis préparés par le vrai agent 2.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prepareQuoteForLead } from "@/agents/devis";
import { approvals, leadEvents, leads, quotes, settings, type Quote } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { createFakeLlmClient } from "@/lib/ai";
import { decideApproval } from "@/lib/approvals";
import { insertContact, insertLead, insertUser } from "@/lib/crm/test-fixtures";
import { seedDefaultServiceArea } from "@/lib/geo";
import { createFakeTelegramClient } from "@/lib/notify";
import { saveWindowGrid, type WindowGrid } from "@/lib/pricing";
import {
  QuoteDecisionError,
  deviationBp,
  formatQuoteNumber,
  modifyAndValidateQuote,
  refuseQuote,
  totalsFromLines,
  validateQuote,
  yearIn,
} from "@/lib/quotes";
import { getSetting, seedDefaultSettings, setSetting } from "@/lib/settings";

const NOW = new Date("2026-12-05T10:00:00Z");

const GRID: WindowGrid = {
  articles: {
    fenetres: { prixCents: 1000, minutes: 6 },
    portesFenetres: { prixCents: 1500, minutes: 8 },
    baies: { prixCents: 2500, minutes: 12 },
    fenetresToit: null,
    vitrines: null,
    portesVitrees: null,
    entrees: null,
  },
  cotesBp: { les_deux: 10000, exterieur: 6000, interieur: 5000 },
  salissureBp: { leger: 10000, standard: 10000, tres_sale: 13000 },
  petitsCarreauxBp: 5000,
  encadrementsBp: 0,
  veranda: null,
  hauteurBp: { plain_pied: 0, un_etage: 1000, plusieurs_etages: null },
  etageSansAscenseur: { aPartirDe: 3, parEtageCents: 0 },
  frequenceRemiseBp: { une_fois: 0, mensuel: 0, trimestriel: 0, semestriel: 1000 },
  visiteAuDelaDeVitres: null,
};

let t: TestDb;
let ownerId: string;

beforeAll(async () => {
  t = await createTestDb();
  await seedDefaultSettings(t.db);
  await seedDefaultServiceArea(t.db);
  ownerId = (await insertUser(t.db, { role: "proprietaire" })).id;
  await saveWindowGrid(t.db, "vitres", GRID, 6000);
});

afterAll(async () => {
  await t.close();
});

/** Pré-devis « à valider » préparé par l'agent 2 (texte rédigé par un faux modèle). */
async function pendingQuote(service: "vitres" | "vitres_professionnels" = "vitres"): Promise<Quote> {
  const contact = await insertContact(t.db, { firstName: "Léa", type: "particulier" });
  const lead = await insertLead(t.db, { contactId: contact.id, status: "qualifie", service, quantity: 6, city: "Melun", distanceKm: 4, qualifiedAt: NOW });
  const llm = createFakeLlmClient([JSON.stringify({ descriptif: "Lavage de 6 fenêtres des deux côtés.", message: "Voici notre proposition pour vos vitres." })]);
  const result = await prepareQuoteForLead({ db: t.db, llm, telegram: createFakeTelegramClient(), appUrl: "https://app.exemple.fr", now: () => NOW }, lead.id);
  expect(result.outcome).toBe("soumis");
  const [quote] = await t.db.select().from(quotes).where(eq(quotes.leadId, lead.id));
  return quote;
}

async function reload(id: string) {
  const [quote] = await t.db.select().from(quotes).where(eq(quotes.id, id));
  const [lead] = await t.db.select().from(leads).where(eq(leads.id, quote.leadId));
  const [approval] = await t.db.select().from(approvals).where(and(eq(approvals.objectType, "quote"), eq(approvals.objectId, id)));
  return { quote, lead, approval };
}

describe("calculs", () => {
  it("numéro, année dans le fuseau, écart et totaux", () => {
    expect(formatQuoteNumber("D", 2026, 7)).toBe("D2026-0007");
    expect(yearIn(new Date("2026-12-31T23:30:00Z"), "Europe/Paris")).toBe(2027);
    expect(deviationBp(10_000, 11_000)).toBe(1_000);
    expect(deviationBp(10_000, 8_999)).toBe(1_001);
    expect(totalsFromLines([{ amountCents: 6000 }, { amountCents: -600 }], 2000)).toEqual({ totalHtCents: 5400, vatCents: 1080, totalTtcCents: 6480 });
    expect(totalsFromLines([{ amountCents: 6000 }], null)).toEqual({ totalHtCents: 6000, vatCents: 0, totalTtcCents: 6000 });
  });
});

describe("valider", () => {
  it("numéros continus, demande « devis validé », assignée à qui valide, file tranchée", async () => {
    await setSetting(t.db, "numerotation", { prefixe: "D", annee: null, dernier: 0 }, null);
    const a = await pendingQuote();
    const b = await pendingQuote();
    expect(await validateQuote(t.db, { quoteId: a.id, userId: ownerId, now: NOW })).toEqual({ number: "D2026-0001" });
    expect(await validateQuote(t.db, { quoteId: b.id, userId: ownerId, now: NOW })).toEqual({ number: "D2026-0002" });

    const { quote, lead, approval } = await reload(a.id);
    expect(quote).toMatchObject({ status: "valide", number: "D2026-0001", finalHtCents: a.totalHtCents, validatedBy: ownerId });
    expect(lead).toMatchObject({ status: "devis_valide", assignedTo: ownerId });
    expect(approval).toMatchObject({ status: "valide", decidedBy: ownerId });
    const events = await t.db.select().from(leadEvents).where(and(eq(leadEvents.leadId, a.leadId), eq(leadEvents.type, "devis_valide")));
    expect(events).toHaveLength(1);
    expect(await getSetting(t.db, "numerotation")).toEqual({ prefixe: "D", annee: 2026, dernier: 2 });
  });

  it("deux validations simultanées : deux numéros consécutifs, aucun doublon", async () => {
    await setSetting(t.db, "numerotation", { prefixe: "D", annee: 2026, dernier: 41 }, null);
    const [a, b] = [await pendingQuote(), await pendingQuote()];
    const numbers = await Promise.all([a, b].map((q) => validateQuote(t.db, { quoteId: q.id, userId: ownerId, now: NOW })));
    expect(numbers.map((n) => n.number).sort()).toEqual(["D2026-0042", "D2026-0043"]);
  });

  it("nouvelle année : la numérotation repart à 1 ; une validation refusée ne consomme pas de numéro", async () => {
    await setSetting(t.db, "numerotation", { prefixe: "D", annee: 2026, dernier: 120 }, null);
    const q = await pendingQuote();
    await validateQuote(t.db, { quoteId: q.id, userId: ownerId, now: NOW });
    // Déjà validé : refus, et le compteur ne bouge pas.
    await expect(validateQuote(t.db, { quoteId: q.id, userId: ownerId, now: NOW })).rejects.toBeInstanceOf(QuoteDecisionError);
    expect((await getSetting(t.db, "numerotation")).dernier).toBe(121);
    const next = await pendingQuote();
    expect(await validateQuote(t.db, { quoteId: next.id, userId: ownerId, now: new Date("2027-01-02T09:00:00Z") })).toEqual({ number: "D2027-0001" });
    // Horloge revenue en arrière : refus plutôt qu'un numéro réutilisé.
    const late = await pendingQuote();
    await expect(validateQuote(t.db, { quoteId: late.id, userId: ownerId, now: NOW })).rejects.toThrow("antérieure");
    expect((await reload(late.id)).quote.status).toBe("a_valider");
    await setSetting(t.db, "numerotation", { prefixe: "D", annee: 2026, dernier: 500 }, null);
  });

  it("visite nécessaire : validée sans numéro ni montant", async () => {
    const q = await pendingQuote("vitres_professionnels");
    expect(q.needsVisit).toBe(true);
    const before = await getSetting(t.db, "numerotation");
    expect(await validateQuote(t.db, { quoteId: q.id, userId: ownerId, now: NOW })).toEqual({ number: null });
    expect((await reload(q.id)).quote).toMatchObject({ status: "valide", number: null, finalHtCents: null });
    expect(await getSetting(t.db, "numerotation")).toEqual(before);
  });
});

describe("modifier ligne par ligne", () => {
  it("écart de 10 % au plus : sans motif ; totaux recalculés par le code, montant calculé gardé", async () => {
    const q = await pendingQuote();
    const computed = q.computedHtCents!;
    const lines = [{ label: "Fenêtres des deux côtés", amountCents: computed + Math.floor(computed / 20) }];
    const result = await modifyAndValidateQuote(t.db, { quoteId: q.id, userId: ownerId, lines, description: "Descriptif corrigé", now: NOW });
    expect(result.deviationBp).toBeLessThanOrEqual(1_000);
    const { quote, approval, lead } = await reload(q.id);
    const totals = totalsFromLines(lines, q.vatRateBp);
    expect(quote).toMatchObject({ status: "valide", computedHtCents: computed, finalHtCents: totals.totalHtCents, totalTtcCents: totals.totalTtcCents, description: "Descriptif corrigé", coverMessage: q.coverMessage });
    expect(quote.number).toMatch(/^D2026-\d{4}$/);
    expect(approval.status).toBe("modifie");
    expect(lead.status).toBe("devis_valide");
    // Les lignes du moteur restent dans les entrées du calcul (traçabilité de l'écart).
    expect((quote.inputs as { resultat: { lines: unknown[] } }).resultat.lines).toEqual(q.lines);
  });

  it("écart de plus de 10 % : motif obligatoire, rien n'est écrit sans lui", async () => {
    const q = await pendingQuote();
    const lines = [{ label: "Forfait négocié", amountCents: Math.round(q.computedHtCents! * 0.7) }];
    const before = await getSetting(t.db, "numerotation");
    await expect(modifyAndValidateQuote(t.db, { quoteId: q.id, userId: ownerId, lines, now: NOW })).rejects.toThrow("motif");
    expect((await reload(q.id)).quote.status).toBe("a_valider");
    expect(await getSetting(t.db, "numerotation")).toEqual(before);
    await modifyAndValidateQuote(t.db, { quoteId: q.id, userId: ownerId, lines, reason: "Client fidèle, geste commercial", now: NOW });
    const { quote, approval } = await reload(q.id);
    expect(quote).toMatchObject({ status: "valide", modificationReason: "Client fidèle, geste commercial" });
    expect(approval.comment).toBe("Client fidèle, geste commercial");
  });

  it("refuse un total nul, une ligne sans libellé, un pré-devis de visite", async () => {
    const q = await pendingQuote();
    await expect(modifyAndValidateQuote(t.db, { quoteId: q.id, userId: ownerId, lines: [{ label: "Rien", amountCents: 0 }], reason: "test motif", now: NOW })).rejects.toThrow("supérieur à zéro");
    await expect(modifyAndValidateQuote(t.db, { quoteId: q.id, userId: ownerId, lines: [{ label: " ", amountCents: 100 }], now: NOW })).rejects.toThrow("libellé");
    const visit = await pendingQuote("vitres_professionnels");
    await expect(modifyAndValidateQuote(t.db, { quoteId: visit.id, userId: ownerId, lines: [{ label: "Vitrines", amountCents: 9000 }], reason: "après visite", now: NOW })).rejects.toThrow("visite");
  });
});

describe("refuser", () => {
  it("motif obligatoire ; la demande redevient « qualifiée », la file est tranchée", async () => {
    const q = await pendingQuote();
    await expect(refuseQuote(t.db, { quoteId: q.id, userId: ownerId, reason: "", now: NOW })).rejects.toThrow("pourquoi");
    expect(await refuseQuote(t.db, { quoteId: q.id, userId: ownerId, reason: "Nombre de vitres faux", recalculate: true, now: NOW })).toEqual({ leadId: q.leadId });
    const { quote, lead, approval } = await reload(q.id);
    expect(quote).toMatchObject({ status: "refuse", number: null });
    expect(lead.status).toBe("qualifie");
    expect(approval).toMatchObject({ status: "refuse", comment: "Nombre de vitres faux" });
  });

  it("après un refus avec recalcul, l'agent 2 prépare une version 2", async () => {
    const q = await pendingQuote();
    await refuseQuote(t.db, { quoteId: q.id, userId: ownerId, reason: "Fiche corrigée", recalculate: true, now: NOW });
    await t.db.update(leads).set({ quantity: 8 }).where(eq(leads.id, q.leadId));
    const llm = createFakeLlmClient([JSON.stringify({ descriptif: "Lavage de 8 fenêtres des deux côtés.", message: "Voici notre nouvelle proposition." })]);
    const again = await prepareQuoteForLead({ db: t.db, llm, telegram: createFakeTelegramClient(), appUrl: "https://app.exemple.fr", now: () => NOW }, q.leadId);
    expect(again.outcome).toBe("soumis");
    const versions = await t.db.select().from(quotes).where(eq(quotes.leadId, q.leadId));
    expect(versions.map((v) => [v.version, v.status]).sort()).toEqual([[1, "refuse"], [2, "a_valider"]]);
  });
});

describe("la file générique ne valide jamais un devis", () => {
  it("decideApproval refuse le type devis : seule la page du devis décide", async () => {
    const q = await pendingQuote();
    const { approval } = await reload(q.id);
    await expect(decideApproval(t.db, { approvalId: approval.id, decision: "valide", userId: ownerId })).rejects.toThrow("page de validation");
    expect((await reload(q.id)).quote.status).toBe("a_valider");
  });

  it("le réglage de numérotation est en base et valide", async () => {
    const [row] = await t.db.select().from(settings).where(eq(settings.key, "numerotation"));
    expect(row).toBeDefined();
  });
});
