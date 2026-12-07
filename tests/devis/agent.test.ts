/**
 * Agent 2 — pré-devis : de la demande qualifiée à la file « À valider ».
 * Base PGlite, faux modèle IA, faux Telegram ; aucun accès réseau.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  findQualifiedLeadsWithoutQuote,
  prepareQuoteForLead,
  prepareQuoteStep,
  submitQuoteStep,
  type DevisDeps,
} from "@/agents/devis";
import { handleLeadQualified, handleQuoteSurveillance, quoteReprocessEventId } from "@/agents/devis/functions";
import { agentRuns, approvals, leadEvents, leads, quotes, type Lead } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { createFakeLlmClient, type FakeLlmClient } from "@/lib/ai";
import { changeLeadStatus } from "@/lib/crm";
import { insertContact, insertLead, insertUser } from "@/lib/crm/test-fixtures";
import { seedDefaultServiceArea } from "@/lib/geo";
import { createFakeTelegramClient, type FakeTelegramClient } from "@/lib/notify";
import {
  formatEuros,
  loadPricingConfig,
  loadWindowGrid,
  priceWindows,
  saveWindowGrid,
  windowPricingInput,
  type PricedQuote,
  type WindowGrid,
} from "@/lib/pricing";
import { SETTINGS_DEFAULTS, getSetting, seedDefaultSettings, setSetting } from "@/lib/settings";
import type { OutgoingEvent, StepTools } from "@/inngest/steps";

const APP_URL = "https://app.exemple.fr";
const OWNER_CHAT = "900000001";
const NOW = new Date("2026-12-05T10:00:00Z");

/** Grille d'EXEMPLE (pas celle du dirigeant). */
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
let telegram: FakeTelegramClient;

beforeAll(async () => {
  t = await createTestDb();
  await seedDefaultSettings(t.db);
  await seedDefaultServiceArea(t.db);
  await insertUser(t.db, { role: "proprietaire", telegramChatId: OWNER_CHAT, active: true });
  await saveWindowGrid(t.db, "vitres", GRID, 6000);
});

afterAll(async () => {
  await t.close();
});

beforeEach(() => {
  telegram = createFakeTelegramClient();
});

function deps(llm: FakeLlmClient): DevisDeps {
  return { db: t.db, llm, telegram, appUrl: APP_URL, now: () => NOW };
}

async function qualifiedLead(values: Partial<Lead> = {}): Promise<Lead> {
  const contact = await insertContact(t.db, {
    firstName: "Léa",
    lastName: "Durand",
    type: "particulier",
    email: "lea.durand@exemple.fr",
    phone: "+33612345678",
  });
  return insertLead(t.db, {
    contactId: contact.id,
    status: "qualifie",
    service: "vitres",
    quantity: 6,
    city: "Melun",
    postcode: "77000",
    addressRaw: "12 rue des Lilas 77000 Melun",
    addressLabel: "12 Rue des Lilas 77000 Melun",
    distanceKm: 4,
    qualifiedAt: NOW,
    ...values,
  });
}

/** Ce que le moteur calcule pour cette demande (référence du test : le moteur est testé à part). */
async function engineQuote(lead: Lead): Promise<PricedQuote> {
  const input = windowPricingInput(lead, "particulier");
  if (!input) throw new Error("entrée attendue");
  const result = priceWindows(input, await loadWindowGrid(t.db, "vitres"), await loadPricingConfig(t.db));
  if (result.kind !== "devis") throw new Error("devis attendu");
  return result;
}

function redaction(descriptif: string, message: string): string {
  return JSON.stringify({ descriptif, message });
}

async function quotesOf(leadId: string) {
  return t.db.select().from(quotes).where(eq(quotes.leadId, leadId));
}

async function approvalsOf(leadId: string) {
  return t.db.select().from(approvals).where(eq(approvals.leadId, leadId));
}

async function eventsOf(leadId: string, type: string) {
  return t.db.select().from(leadEvents).where(and(eq(leadEvents.leadId, leadId), eq(leadEvents.type, type)));
}

describe("pré-devis complet", () => {
  it("calcule par le moteur, fait rédiger, met en validation et prévient l'équipe", async () => {
    const lead = await qualifiedLead();
    const expected = await engineQuote(lead);
    const ttc = formatEuros(expected.totalTtcCents);
    const llm = createFakeLlmClient([
      redaction(
        "Lavage de 6 fenêtres, des deux côtés, cadres compris. Intervention sur place avec notre matériel.",
        `Vous trouverez ci-joint notre devis pour le lavage de vos vitres, d'un montant de ${ttc} TTC. Nous restons à votre disposition pour toute question.`,
      ),
    ]);

    const result = await prepareQuoteForLead(deps(llm), lead.id);
    expect(result).toMatchObject({ outcome: "soumis", redaction: "ok" });

    // Montants : uniquement ceux du moteur.
    const [quote] = await quotesOf(lead.id);
    expect(quote).toMatchObject({
      version: 1,
      status: "a_valider",
      totalHtCents: expected.totalHtCents,
      vatCents: expected.vatCents,
      totalTtcCents: expected.totalTtcCents,
      computedHtCents: expected.totalHtCents,
      finalHtCents: null,
      estimatedMinutes: expected.estimatedMinutes,
      needsVisit: false,
      number: null,
    });
    expect(quote.lines).toEqual(expected.lines);
    expect(quote.description).toContain("6 fenêtres");
    expect(quote.coverMessage).toContain(ttc);
    expect(quote.inputs).toMatchObject({ moteur: "vitres", resultat: { kind: "devis", totalTtcCents: expected.totalTtcCents } });

    // File « À valider » et statut.
    const [approval] = await approvalsOf(lead.id);
    expect(approval).toMatchObject({ type: "devis", objectType: "quote", objectId: quote.id, status: "en_attente", proposedBy: "devis" });
    expect(approval.summary).toBe(`Pré-devis ${ttc} TTC — Lavage de vitres (logement)`);
    const [after] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
    expect(after.status).toBe("devis_a_valider");
    const [statusEvent] = await eventsOf(lead.id, "statut_change");
    expect(statusEvent).toMatchObject({ actorType: "agent", actorId: "devis", data: { from: "qualifie", to: "devis_a_valider" } });

    // Telegram : prénom, prestation, montant, commune, lien ; jamais de coordonnées.
    expect(telegram.sent).toHaveLength(1);
    const text = telegram.sent[0].text;
    expect(text).toContain("Pré-devis à valider");
    expect(text).toContain("Léa");
    expect(text).toContain("Melun");
    expect(text).toContain(`${APP_URL}/devis/${quote.id}`);
    for (const secret of ["Durand", "lea.durand", "612345678", "rue des Lilas"]) expect(text).not.toContain(secret);

    // Données minimales vers l'IA : le pré-devis, ni nom, ni coordonnées, ni adresse.
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0].model).toBe(SETTINGS_DEFAULTS.ia.modeleRedaction);
    expect(llm.calls[0].userContent).toContain(ttc);
    for (const secret of ["Léa", "Durand", "lea.durand", "612345678", "Lilas", "Melun"]) expect(llm.calls[0].userContent).not.toContain(secret);
    const runs = await t.db.select().from(agentRuns).where(and(eq(agentRuns.leadId, lead.id), eq(agentRuns.agent, "devis")));
    expect(runs.map((r) => [r.step, r.status])).toEqual([["redaction", "ok"]]);
  });

  it("rejouée, ne recalcule rien, ne crée ni seconde validation ni seconde alerte", async () => {
    const lead = await qualifiedLead();
    const llm = createFakeLlmClient([redaction("Lavage de 6 fenêtres des deux côtés, cadres compris.", "Voici notre proposition pour le lavage de vos vitres.")]);
    await prepareQuoteForLead(deps(llm), lead.id);
    const again = await prepareQuoteForLead(deps(llm), lead.id);
    // Rejeu complet : le devis existant est repris tel quel (ni recalcul, ni nouvelle rédaction).
    expect(again).toMatchObject({ outcome: "soumis", redaction: "deja_fait" });
    // Étapes rejouées une à une (reprise Inngest) : mêmes résultats, aucun doublon.
    const [quote] = await quotesOf(lead.id);
    expect(await prepareQuoteStep(deps(llm), lead.id)).toEqual({ status: "existant", quoteId: quote.id });
    expect(await submitQuoteStep(deps(llm), quote.id)).toMatchObject({ status: "soumis" });
    expect(await quotesOf(lead.id)).toHaveLength(1);
    expect(await approvalsOf(lead.id)).toHaveLength(1);
    expect(await eventsOf(lead.id, "devis_soumis")).toHaveLength(1);
    expect(await eventsOf(lead.id, "notification_equipe")).toHaveLength(1);
    expect(telegram.sent).toHaveLength(1);
    expect(llm.calls).toHaveLength(1);
  });
});

describe("contrôle des montants rédigés par l'IA", () => {
  it("un montant inventé est rejeté, puis corrigé au second essai", async () => {
    const lead = await qualifiedLead();
    const expected = await engineQuote(lead);
    const llm = createFakeLlmClient([
      redaction("Lavage de 6 fenêtres des deux côtés.", "Votre devis s'élève à 9 999 € seulement, une affaire !"),
      redaction("Lavage de 6 fenêtres des deux côtés.", `Votre devis s'élève à ${formatEuros(expected.totalTtcCents)} TTC.`),
    ]);
    expect(await prepareQuoteForLead(deps(llm), lead.id)).toMatchObject({ outcome: "soumis", redaction: "ok" });
    expect(llm.calls).toHaveLength(2);
    expect(llm.calls[1].userContent).toContain("montant absent du pré-devis");
    expect(llm.calls[1].userContent).not.toContain("9 999");
    const [quote] = await quotesOf(lead.id);
    expect(quote.coverMessage).not.toContain("9 999");
  });

  it("deux textes non conformes : aucun texte enregistré, le devis part quand même en validation", async () => {
    const lead = await qualifiedLead();
    const wrong = redaction("Lavage de 6 fenêtres des deux côtés.", "Comptez 50 € de moins si vous payez en espèces.");
    const llm = createFakeLlmClient([wrong, wrong]);
    expect(await prepareQuoteForLead(deps(llm), lead.id)).toMatchObject({ outcome: "soumis", redaction: "sortie_invalide" });
    const [quote] = await quotesOf(lead.id);
    expect(quote).toMatchObject({ status: "a_valider", description: null, coverMessage: null });
    expect(await eventsOf(lead.id, "devis_redaction_echec")).toHaveLength(1);
    expect(await approvalsOf(lead.id)).toHaveLength(1);
    const runs = await t.db.select().from(agentRuns).where(eq(agentRuns.leadId, lead.id));
    expect(runs.map((r) => r.status)).toEqual(["sortie_invalide", "sortie_invalide"]);
  });
});

describe("visite nécessaire", () => {
  it("aucune grille pour la prestation : aucun montant nulle part, visite à proposer", async () => {
    const lead = await qualifiedLead({ service: "vitres_professionnels" });
    const llm = createFakeLlmClient([
      redaction("Lavage des vitrines et portes vitrées du commerce.", "Comptez environ 150 € pour ce type de vitrine."),
      redaction(
        "Lavage des vitrines et portes vitrées du commerce, intérieur et extérieur.",
        "Pour vous proposer un devis précis, une visite sur place est nécessaire. Nous vous contactons pour convenir d'un moment.",
      ),
    ]);
    expect(await prepareQuoteForLead(deps(llm), lead.id)).toMatchObject({ outcome: "soumis", redaction: "ok" });
    const [quote] = await quotesOf(lead.id);
    expect(quote).toMatchObject({ needsVisit: true, totalHtCents: null, totalTtcCents: null, lines: [] });
    expect(quote.coverMessage).toContain("visite");
    expect(llm.calls[0].userContent).not.toMatch(/€/);
    expect(llm.calls[0].userContent).not.toContain("grille");
    const [approval] = await approvalsOf(lead.id);
    expect(approval.summary).toMatch(/^Visite à proposer/);
    expect(telegram.sent[0].text).toContain("Visite à proposer");
    expect(telegram.sent[0].text).not.toContain("Montant");
  });
});

describe("le choix d'une personne prime", () => {
  it("demande déjà déplacée par une personne : rien n'est calculé", async () => {
    const lead = await qualifiedLead({ status: "contacte" });
    const llm = createFakeLlmClient([]);
    expect(await prepareQuoteForLead(deps(llm), lead.id)).toEqual({ outcome: "inchange" });
    expect(await quotesOf(lead.id)).toHaveLength(0);
  });

  it("déplacée pendant le calcul : le brouillon reste sur la fiche, rien en validation", async () => {
    const lead = await qualifiedLead();
    const prepared = await prepareQuoteStep(deps(createFakeLlmClient([])), lead.id);
    await changeLeadStatus(t.db, { leadId: lead.id, to: "contacte", actorType: "humain", actorId: null });
    expect(await submitQuoteStep(deps(createFakeLlmClient([])), prepared.quoteId!)).toEqual({ status: "inchange" });
    const [quote] = await quotesOf(lead.id);
    expect(quote.status).toBe("brouillon");
    expect(await approvalsOf(lead.id)).toHaveLength(0);
    expect(await eventsOf(lead.id, "devis_non_soumis")).toHaveLength(1);
    const [after] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
    expect(after.status).toBe("contacte");
  });

  it("prestation que le moteur ne chiffre pas : une personne fait le devis", async () => {
    const lead = await qualifiedLead({ service: "canape", quantity: null });
    expect(await prepareQuoteForLead(deps(createFakeLlmClient([])), lead.id)).toEqual({ outcome: "hors_moteur" });
    expect(await quotesOf(lead.id)).toHaveLength(0);
    expect(await eventsOf(lead.id, "devis_non_chiffre")).toHaveLength(1);
  });
});

describe("coupe-circuit", () => {
  it("agent arrêté : la demande reste qualifiée, l'équipe est prévenue une fois", async () => {
    const agents = await getSetting(t.db, "agents");
    await setSetting(t.db, "agents", { ...agents, agents: { ...agents.agents, devis: { ...agents.agents.devis, actif: false } } }, null);
    try {
      const lead = await qualifiedLead();
      const llm = createFakeLlmClient([]);
      expect(await prepareQuoteForLead(deps(llm), lead.id)).toEqual({ outcome: "bloque" });
      expect(await prepareQuoteForLead(deps(llm), lead.id)).toEqual({ outcome: "bloque" });
      expect(await quotesOf(lead.id)).toHaveLength(0);
      expect(await eventsOf(lead.id, "agent_bloque")).toHaveLength(1);
      expect(telegram.sent).toHaveLength(1);
      const [after] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
      expect(after.status).toBe("qualifie");
    } finally {
      await setSetting(t.db, "agents", agents, null);
    }
  });
});

describe("filet de sécurité", () => {
  it("renvoie une fois les demandes qualifiées depuis 10 min à 24 h sans devis", async () => {
    const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
    const due = await qualifiedLead({ qualifiedAt: minutesAgo(20) });
    const tooRecent = await qualifiedLead({ qualifiedAt: minutesAgo(5) });
    const tooOld = await qualifiedLead({ qualifiedAt: minutesAgo(48 * 60) });
    const found = await findQualifiedLeadsWithoutQuote({ db: t.db, now: () => NOW }, 10, 500);
    expect(found).toContain(due.id);
    expect(found).not.toContain(tooRecent.id);
    expect(found).not.toContain(tooOld.id);
    expect(await findQualifiedLeadsWithoutQuote({ db: t.db, now: () => NOW }, 10, 500)).not.toContain(due.id);
  });
});

describe("câblage Inngest", () => {
  function fakeStep() {
    const ran: string[] = [];
    const sent: OutgoingEvent[] = [];
    const step: StepTools = {
      run: async (id, fn) => {
        ran.push(id);
        return fn();
      },
      sleepUntil: async () => {},
      sendEvent: async (_id, events) => {
        sent.push(...(Array.isArray(events) ? events : [events]));
      },
    };
    return { step, ran, sent };
  }

  it("une étape par phase : contrôle, calcul, rédaction, validation", async () => {
    const lead = await qualifiedLead();
    const { step, ran } = fakeStep();
    const llm = createFakeLlmClient([redaction("Lavage de 6 fenêtres des deux côtés.", "Voici notre proposition pour vos vitres.")]);
    const result = await handleLeadQualified({ leadId: lead.id, step, deps: deps(llm) });
    expect(result).toMatchObject({ outcome: "soumis", redaction: "ok" });
    expect(ran).toEqual(["controle", "calcul", "redaction", "validation"]);
  });

  it("filet de sécurité : renvoie l'événement « lead qualifié » avec un identifiant dédié", async () => {
    const lead = await qualifiedLead({ qualifiedAt: new Date(NOW.getTime() - 15 * 60_000) });
    const { step, sent } = fakeStep();
    await handleQuoteSurveillance({ step, deps: { db: t.db, now: () => NOW } });
    expect(sent).toContainEqual(expect.objectContaining({ name: "collecte/lead.qualifie", data: { leadId: lead.id }, id: quoteReprocessEventId(lead.id) }));
  });
});

describe("offre de bienvenue", () => {
  const OFFER = { active: true, remiseBp: 2000, du: "2026-12-01", au: "2026-12-31", lieux: ["maison" as const], libelle: "Offre de bienvenue, 1re intervention" };

  beforeAll(async () => {
    await setSetting(t.db, "offreBienvenue", OFFER, null);
  });
  afterAll(async () => {
    await setSetting(t.db, "offreBienvenue", SETTINGS_DEFAULTS.offreBienvenue, null);
  });

  async function preparedLines(leadId: string) {
    const r = await prepareQuoteStep({ db: t.db }, leadId);
    expect(r.status).toBe("cree");
    const [quote] = await quotesOf(leadId);
    return { quote, lines: quote.lines as Array<{ code: string; amountCents: number }> };
  }

  it("nouveau client, demande dans les dates : -20 % sur le pré-devis, offre gardée dans l'entrée du calcul", async () => {
    // 10 fenêtres standard = 100 € ; -20 % = 80 €.
    const lead = await qualifiedLead({ quantity: 10, receivedAt: NOW });
    const { quote, lines } = await preparedLines(lead.id);
    expect(lines.find((l) => l.code === "bienvenue")?.amountCents).toBe(-2000);
    const withoutOffer = await engineQuote({ ...lead });
    expect(quote.totalHtCents).toBe(withoutOffer.totalHtCents - 2000);
    expect((quote.inputs as { entree: { welcomeOffer: unknown } }).entree.welcomeOffer).toEqual({ remiseBp: 2000, libelle: OFFER.libelle });
  });

  it("client qui a déjà signé une prestation, ou demande arrivée après la fin de l'offre : prix normal", async () => {
    const lead = await qualifiedLead({ quantity: 10, receivedAt: NOW });
    await insertLead(t.db, { contactId: lead.contactId, status: "signe", service: "vitres", quantity: 8 });
    const returning = await preparedLines(lead.id);
    expect(returning.lines.some((l) => l.code === "bienvenue")).toBe(false);
    expect(returning.quote.totalHtCents).toBe((await engineQuote(lead)).totalHtCents);

    const late = await qualifiedLead({ quantity: 10, receivedAt: new Date("2027-01-01T09:00:00Z") });
    expect((await preparedLines(late.id)).lines.some((l) => l.code === "bienvenue")).toBe(false);
  });
});
