/**
 * Phase 2d — PDF et envoi du devis. Critère d'acceptation de la SPEC : « test automatisé prouvant
 * qu'aucun devis ne part sans validation ». Base PGlite, faux fournisseurs ; aucun accès réseau.
 */
import { and, eq, like } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareQuoteForLead } from "@/agents/devis";
import { approvals, leadEvents, messages, quotes, templates, type Quote } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { createFakeLlmClient } from "@/lib/ai";
import { insertContact, insertLead, insertUser } from "@/lib/crm/test-fixtures";
import { seedDefaultServiceArea } from "@/lib/geo";
import { createFakeEmailProvider, createFakeSmsProvider, seedDefaultTemplates, type FakeEmailProvider, type MessagingDeps } from "@/lib/messaging";
import { resetEnvCache, testEnvValues } from "@/lib/messaging/test-fixtures";
import { createFakeTelegramClient } from "@/lib/notify";
import { saveWindowGrid, type WindowGrid } from "@/lib/pricing";
import {
  QuoteDecisionError,
  contractPdf,
  createQuoteAttachmentResolver,
  quotePdf,
  quoteSendKey,
  readContractDocument,
  readQuoteDocument,
  refuseQuote,
  renderQuotePdf,
  sendQuoteToClient,
  validateQuote,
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
let email: FakeEmailProvider;

beforeAll(async () => {
  for (const [k, v] of Object.entries(testEnvValues())) vi.stubEnv(k, v);
  resetEnvCache();
  t = await createTestDb();
  await seedDefaultSettings(t.db);
  await seedDefaultServiceArea(t.db);
  await seedDefaultTemplates(t.db);
  ownerId = (await insertUser(t.db, { role: "proprietaire" })).id;
  await saveWindowGrid(t.db, "vitres", GRID, 6000);
  const societe = await getSetting(t.db, "societe");
  await setSetting(t.db, "societe", { ...societe, nom: "Albâtre", siret: "123 456 789 00012", adresse: "1 rue du Test 77000 Melun", assuranceRcPro: "Assureur Test, contrat 42" }, null);
});

afterAll(async () => {
  await t.close();
  vi.unstubAllEnvs();
  resetEnvCache();
});

beforeEach(() => {
  email = createFakeEmailProvider();
});

function messaging(): MessagingDeps {
  return { db: t.db, email, sms: createFakeSmsProvider(), now: () => NOW, attachmentsFor: createQuoteAttachmentResolver(t.db) };
}

async function setSimulation(on: boolean) {
  const agents = await getSetting(t.db, "agents");
  await setSetting(t.db, "agents", { ...agents, simulationGlobale: on }, null);
}

/** Pré-devis « à valider » préparé par l'agent 2, client avec email et consentement. */
async function pendingQuote(contactValues: Record<string, unknown> = {}, leadValues: Record<string, unknown> = {}): Promise<Quote> {
  const contact = await insertContact(t.db, {
    firstName: "Léa",
    lastName: "Durand",
    type: "particulier",
    email: "lea.durand@exemple.fr",
    consentAt: NOW,
    consentText: "J'accepte d'être recontactée.",
    ...contactValues,
  });
  const lead = await insertLead(t.db, {
    contactId: contact.id,
    status: "qualifie",
    service: "vitres",
    quantity: 6,
    city: "Melun",
    postcode: "77000",
    addressLabel: "12 Rue des Lilas 77000 Melun",
    distanceKm: 4,
    qualifiedAt: NOW,
    ...leadValues,
  });
  const llm = createFakeLlmClient([JSON.stringify({ descriptif: "Lavage de 6 fenêtres des deux côtés.", message: "Voici notre proposition pour vos vitres." })]);
  await prepareQuoteForLead({ db: t.db, llm, telegram: createFakeTelegramClient(), appUrl: "https://app.exemple.fr", now: () => NOW }, lead.id);
  const [quote] = await t.db.select().from(quotes).where(eq(quotes.leadId, lead.id));
  return quote;
}

async function sendMessagesOf(quoteId: string) {
  return t.db.select().from(messages).where(like(messages.idempotencyKey, `devis:${quoteId}:envoi%`));
}

describe("aucun devis ne part sans validation (critère de la SPEC)", () => {
  it("l'agent 2 n'écrit ni n'envoie aucun message au client", async () => {
    const q = await pendingQuote();
    expect(await t.db.select().from(messages).where(eq(messages.leadId, q.leadId))).toHaveLength(0);
    expect(email.calls).toBe(0);
  });

  it("un pré-devis à valider, refusé ou en brouillon ne peut pas être envoyé : rien n'est écrit ni envoyé", async () => {
    await setSimulation(false);
    try {
      const pending = await pendingQuote();
      await expect(sendQuoteToClient(messaging(), { quoteId: pending.id, userId: ownerId })).rejects.toThrow("pas validé");

      const refused = await pendingQuote();
      await refuseQuote(t.db, { quoteId: refused.id, userId: ownerId, reason: "Pas maintenant", now: NOW });
      await expect(sendQuoteToClient(messaging(), { quoteId: refused.id, userId: ownerId })).rejects.toBeInstanceOf(QuoteDecisionError);

      const draft = await pendingQuote();
      await t.db.update(quotes).set({ status: "brouillon" }).where(eq(quotes.id, draft.id));
      await expect(sendQuoteToClient(messaging(), { quoteId: draft.id, userId: ownerId })).rejects.toBeInstanceOf(QuoteDecisionError);

      for (const q of [pending, refused, draft]) expect(await sendMessagesOf(q.id)).toHaveLength(0);
      expect(email.calls).toBe(0);
    } finally {
      await setSimulation(true);
    }
  });

  it("même la file « À valider » ne fait pas partir un email de devis sans son PDF", async () => {
    const resolver = createQuoteAttachmentResolver(t.db);
    const q = await pendingQuote();
    await expect(resolver({ templateKey: "devis_envoi", idempotencyKey: quoteSendKey(q.id) })).rejects.toThrow("PDF du devis introuvable");
    expect(await resolver({ templateKey: "accuse_reception", idempotencyKey: "x" })).toEqual([]);
  });
});

describe("contenu figé et PDF", () => {
  it("la validation fige le contenu du devis ; le PDF en est tiré", async () => {
    const q = await pendingQuote();
    const { number } = await validateQuote(t.db, { quoteId: q.id, userId: ownerId, now: NOW });
    const [validated] = await t.db.select().from(quotes).where(eq(quotes.id, q.id));
    const doc = readQuoteDocument(validated);
    expect(doc).toMatchObject({
      numero: number,
      dateEmission: "2026-12-05",
      dateValidite: "2027-01-04",
      societe: { nom: "Albâtre", siret: "123 456 789 00012", assuranceRcPro: "Assureur Test, contrat 42" },
      client: { nom: "Léa Durand", adresseIntervention: "12 Rue des Lilas 77000 Melun" },
      totalHtCents: q.totalHtCents,
      totalTtcCents: q.totalTtcCents,
      descriptif: "Lavage de 6 fenêtres des deux côtés.",
    });

    // Changer la fiche Société ensuite ne change pas un devis déjà numéroté.
    const societe = await getSetting(t.db, "societe");
    await setSetting(t.db, "societe", { ...societe, siret: "999 999 999 99999" }, null);
    const pdf = await quotePdf(t.db, q.id);
    await setSetting(t.db, "societe", societe, null);
    expect(pdf?.filename).toBe(`devis-${number}.pdf`);
    expect(readQuoteDocument((await t.db.select().from(quotes).where(eq(quotes.id, q.id)))[0])?.societe.siret).toBe("123 456 789 00012");
    const loaded = await PDFDocument.load(pdf!.bytes);
    expect(loaded.getPageCount()).toBe(1);
    expect(loaded.getTitle()).toBe(`Devis ${number}`);
  });

  it("offre de bienvenue sur un abonnement : ligne de remise et prix des passages suivants imprimés", async () => {
    const offer = await getSetting(t.db, "offreBienvenue");
    await setSetting(t.db, "offreBienvenue", { ...offer, active: true, remiseBp: 2000, du: null, au: null, lieux: ["maison"] }, null);
    try {
      const contact = await insertContact(t.db, { firstName: "Paul", lastName: "Martin", type: "particulier", email: "paul.martin@exemple.fr", consentAt: NOW });
      const lead = await insertLead(t.db, {
        contactId: contact.id,
        status: "qualifie",
        service: "vitres",
        city: "Melun",
        postcode: "77000",
        distanceKm: 4,
        qualifiedAt: NOW,
        receivedAt: NOW,
        options: { vitres: { lieu: "maison", quantites: { fenetres: 10 }, cotes: "les_deux", hauteur: "plain_pied", frequence: "semestriel", options: [] } },
      });
      const llm = createFakeLlmClient([JSON.stringify({ descriptif: "Lavage de 10 fenêtres.", message: "Voici notre proposition." })]);
      await prepareQuoteForLead({ db: t.db, llm, telegram: createFakeTelegramClient(), appUrl: "https://app.exemple.fr", now: () => NOW }, lead.id);
      const [q] = await t.db.select().from(quotes).where(eq(quotes.leadId, lead.id));
      // 10 fenêtres à 10 € : -20 % (offre) au lieu de -10 % (2 fois par an).
      expect((q.lines as Array<{ code: string; amountCents: number }>).find((l) => l.code === "bienvenue")?.amountCents).toBe(-2000);
      const engine = (q.inputs as { resultat: { followingPassages: { totalHtCents: number; mention: string } } }).resultat.followingPassages;
      expect(engine.totalHtCents).toBe(9000);
      expect(engine.mention).toContain("Passages suivants (2 fois par an)");

      await validateQuote(t.db, { quoteId: q.id, userId: ownerId, now: NOW });
      const [row] = await t.db.select().from(quotes).where(eq(quotes.id, q.id));
      expect(readQuoteDocument(row)?.passagesSuivants).toEqual(engine);
      const pdf = await quotePdf(t.db, q.id);
      expect((await PDFDocument.load(pdf!.bytes)).getPageCount()).toBe(1);
    } finally {
      await setSetting(t.db, "offreBienvenue", offer, null);
    }
  });

  it("beaucoup de lignes et des caractères hors police : plusieurs pages, sans erreur", async () => {
    const q = await pendingQuote();
    await validateQuote(t.db, { quoteId: q.id, userId: ownerId, now: NOW });
    const [row] = await t.db.select().from(quotes).where(eq(quotes.id, q.id));
    const doc = readQuoteDocument(row)!;
    const many = {
      ...doc,
      descriptif: "Vitres ≈ 30 m² — « très » sales 🙂\nDeuxième ligne",
      lignes: Array.from({ length: 45 }, (_, i) => ({ libelle: `Ligne ${i + 1} : vitre ${"très ".repeat(i % 7)}longue`, quantite: 1, prixUnitaireCents: 100, montantCents: 100 })),
    };
    const bytes = await renderQuotePdf(many);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(1);
  });
});

describe("envoi au client", () => {
  it("mode simulation : rien ne part, la décision humaine est tracée", async () => {
    const q = await pendingQuote();
    await validateQuote(t.db, { quoteId: q.id, userId: ownerId, now: NOW });
    const result = await sendQuoteToClient(messaging(), { quoteId: q.id, userId: ownerId });
    expect(result.status).toBe("simule");
    expect(email.calls).toBe(0);
    const [message] = await sendMessagesOf(q.id);
    expect(message).toMatchObject({ status: "simule", templateKey: "devis_envoi", channel: "email" });
    expect(message.content.startsWith("Bonjour")).toBe(true);
    expect(message.content).not.toContain("Assistant automatique");
    // Modèle non pré-approuvé : le clic vaut validation, enregistrée au nom de la personne.
    const [approval] = await t.db.select().from(approvals).where(eq(approvals.objectId, message.id));
    expect(approval).toMatchObject({ type: "message", status: "valide", decidedBy: ownerId });
    expect((await t.db.select().from(quotes).where(eq(quotes.id, q.id)))[0].status).toBe("valide");
  });

  it("hors simulation : email parti avec le PDF joint, devis « envoyé », pas de second envoi au re-clic", async () => {
    await setSimulation(false);
    try {
      const q = await pendingQuote();
      const { number } = await validateQuote(t.db, { quoteId: q.id, userId: ownerId, now: NOW });
      expect(await sendQuoteToClient(messaging(), { quoteId: q.id, userId: ownerId })).toMatchObject({ status: "envoye" });
      expect(email.sent).toHaveLength(1);
      const sent = email.sent[0];
      expect(sent.to).toBe("lea.durand@exemple.fr");
      expect(sent.subject).toBe(`Votre devis ${number} – Albâtre`);
      expect(sent.text).toContain("Voici notre proposition pour vos vitres.");
      expect(sent.text).toContain(`devis n° ${number}`);
      expect(sent.attachments?.[0]).toMatchObject({ filename: `devis-${number}.pdf`, contentType: "application/pdf" });
      expect(new TextDecoder().decode(sent.attachments![0].content.slice(0, 5))).toBe("%PDF-");
      const [after] = await t.db.select().from(quotes).where(eq(quotes.id, q.id));
      expect(after.status).toBe("envoye");
      expect(await t.db.select().from(leadEvents).where(and(eq(leadEvents.leadId, q.leadId), eq(leadEvents.type, "devis_envoye")))).toHaveLength(1);

      expect(await sendQuoteToClient(messaging(), { quoteId: q.id, userId: ownerId })).toMatchObject({ status: "envoye" });
      expect(email.sent).toHaveLength(1);
    } finally {
      await setSimulation(true);
    }
  });

  it("après une simulation, l'envoi réel part avec une nouvelle clé ; modèle pré-approuvé : pas de validation en plus", async () => {
    const q = await pendingQuote();
    await validateQuote(t.db, { quoteId: q.id, userId: ownerId, now: NOW });
    expect((await sendQuoteToClient(messaging(), { quoteId: q.id, userId: ownerId })).status).toBe("simule");
    await t.db.update(templates).set({ approvedAt: NOW, approvedBy: ownerId }).where(eq(templates.key, "devis_envoi"));
    await setSimulation(false);
    try {
      expect((await sendQuoteToClient(messaging(), { quoteId: q.id, userId: ownerId })).status).toBe("envoye");
      const sends = await sendMessagesOf(q.id);
      expect(sends.map((m) => [m.idempotencyKey, m.status]).sort()).toEqual([
        [quoteSendKey(q.id), "simule"],
        [quoteSendKey(q.id, 2), "envoye"],
      ]);
      const real = sends.find((m) => m.status === "envoye")!;
      expect(real.approvalId).toBeNull();
    } finally {
      await setSimulation(true);
      await t.db.update(templates).set({ approvedAt: null, approvedBy: null }).where(eq(templates.key, "devis_envoi"));
    }
  });

  it("client sans email : rien n'est envoyé, il faut envoyer le PDF à la main", async () => {
    const q = await pendingQuote({ email: null });
    await validateQuote(t.db, { quoteId: q.id, userId: ownerId, now: NOW });
    expect(await sendQuoteToClient(messaging(), { quoteId: q.id, userId: ownerId })).toEqual({ status: "sans_email" });
    expect(await sendMessagesOf(q.id)).toHaveLength(0);
  });
});

describe("contrat d'entretien (passages réguliers)", () => {
  it("devis trimestriel validé : contrat figé avec lui, même référence et mêmes montants, PDF téléchargeable", async () => {
    const q = await pendingQuote({ firstName: "Anne", email: "anne@exemple.fr" }, { options: { indications: { frequence: "trimestriel" } } });
    expect(await contractPdf(t.db, q.id)).toBeNull();
    const { number } = await validateQuote(t.db, { quoteId: q.id, userId: ownerId, now: NOW });
    const [row] = await t.db.select().from(quotes).where(eq(quotes.id, q.id));
    const doc = readQuoteDocument(row);
    const contract = readContractDocument(row);
    expect(contract).not.toBeNull();
    expect(contract?.reference).toBe(number);
    expect(contract?.formule).toBe("Quatre saisons");
    expect(contract?.consommateur).toBe(true);
    expect(contract?.prix.parPassage.ttcCents).toBe(doc?.totalTtcCents);
    expect(contract?.client.nom).toBe(doc?.client.nom);

    // Changer les clauses ensuite ne modifie pas un contrat déjà établi.
    const terms = await getSetting(t.db, "contrat");
    await setSetting(t.db, "contrat", { ...terms, dureeMois: 12 }, null);
    const pdf = await contractPdf(t.db, q.id);
    expect(pdf?.filename).toBe(`contrat-${number}.pdf`);
    expect((await PDFDocument.load(pdf!.bytes)).getPageCount()).toBeGreaterThanOrEqual(2);
    const [after] = await t.db.select().from(quotes).where(eq(quotes.id, q.id));
    expect(readContractDocument(after)?.articles).toEqual(contract?.articles);
    await setSetting(t.db, "contrat", terms, null);
  });

  it("passage unique : aucun contrat", async () => {
    const q = await pendingQuote({ firstName: "Paul", email: "paul@exemple.fr" }, { options: { indications: { frequence: "une_fois" } } });
    await validateQuote(t.db, { quoteId: q.id, userId: ownerId, now: NOW });
    const [row] = await t.db.select().from(quotes).where(eq(quotes.id, q.id));
    expect(readQuoteDocument(row)).not.toBeNull();
    expect(readContractDocument(row)).toBeNull();
    expect(await contractPdf(t.db, q.id)).toBeNull();
  });
});
