/**
 * Agent 3 — relances des devis envoyés : J+2, J+7, J+14 (+ dernier appel), J+30 (perdu, sans
 * réponse) ; arrêt dès un changement de statut, un appel ou une réponse (critère d'acceptation).
 * Base PGlite, faux fournisseurs, horloge réglable à partir de la date réelle d'envoi.
 */
import { and, eq, like } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareQuoteForLead } from "@/agents/devis";
import { findQuotesToFollowUp, followUpMessageKey, quoteSentAt, runQuoteFollowUp, type RelancesDeps } from "@/agents/relances";
import { handleQuoteFollowUps } from "@/agents/relances/functions";
import { appointments, leadEvents, leads, messages, quotes, templates, type Quote } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { createFakeLlmClient } from "@/lib/ai";
import { createAppointment } from "@/lib/agenda";
import { addLeadNote, changeLeadStatus } from "@/lib/crm";
import { insertContact, insertLead, insertUser } from "@/lib/crm/test-fixtures";
import { seedDefaultServiceArea } from "@/lib/geo";
import { createFakeEmailProvider, createFakeSmsProvider, seedDefaultTemplates, type FakeEmailProvider } from "@/lib/messaging";
import { resetEnvCache, testEnvValues } from "@/lib/messaging/test-fixtures";
import { createFakeTelegramClient, type FakeTelegramClient } from "@/lib/notify";
import { saveWindowGrid, type WindowGrid } from "@/lib/pricing";
import { createQuoteAttachmentResolver, sendQuoteToClient, validateQuote } from "@/lib/quotes";
import { getSetting, seedDefaultSettings, setSetting } from "@/lib/settings";
import type { StepTools } from "@/inngest/steps";

const DAY = 86_400_000;
const GRID: WindowGrid = {
  articles: {
    fenetres: { prixCents: 1000, minutes: 6 },
    portesFenetres: null,
    baies: null,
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
let telegram: FakeTelegramClient;
let clock = new Date();

beforeAll(async () => {
  for (const [k, v] of Object.entries(testEnvValues())) vi.stubEnv(k, v);
  resetEnvCache();
  t = await createTestDb();
  await seedDefaultSettings(t.db);
  await seedDefaultServiceArea(t.db);
  await seedDefaultTemplates(t.db);
  ownerId = (await insertUser(t.db, { role: "proprietaire", telegramChatId: "900000001" })).id;
  await saveWindowGrid(t.db, "vitres", GRID, 6000);
  // Envois réels (faux fournisseurs) : simulation globale coupée, agent 3 allumé.
  const agents = await getSetting(t.db, "agents");
  await setSetting(t.db, "agents", { ...agents, simulationGlobale: false, agents: { ...agents.agents, relances: { actif: true, simulation: false, critique: false } } }, null);
});

afterAll(async () => {
  await t.close();
  vi.unstubAllEnvs();
  resetEnvCache();
});

beforeEach(() => {
  email = createFakeEmailProvider();
  telegram = createFakeTelegramClient();
});

function deps(): RelancesDeps {
  const now = () => clock;
  return {
    db: t.db,
    messaging: { db: t.db, email, sms: createFakeSmsProvider(), now, attachmentsFor: createQuoteAttachmentResolver(t.db) },
    telegram,
    appUrl: "https://app.exemple.fr",
    now,
  };
}

/** Devis préparé, validé et ENVOYÉ au client ; renvoie le devis et la date réelle d'envoi. */
async function sentQuote(contactValues: Record<string, unknown> = {}): Promise<{ quote: Quote; sentAt: Date }> {
  clock = new Date();
  const contact = await insertContact(t.db, {
    firstName: "Léa",
    type: "particulier",
    email: `lea${Math.random().toString(36).slice(2, 8)}@exemple.fr`,
    consentAt: clock,
    consentText: "J'accepte d'être recontactée.",
    ...contactValues,
  });
  const lead = await insertLead(t.db, { contactId: contact.id, status: "qualifie", service: "vitres", quantity: 6, city: "Melun", distanceKm: 4, qualifiedAt: clock });
  const llm = createFakeLlmClient([JSON.stringify({ descriptif: "Lavage de 6 fenêtres des deux côtés.", message: "Voici notre proposition pour vos vitres." })]);
  await prepareQuoteForLead({ db: t.db, llm, telegram: createFakeTelegramClient(), appUrl: "https://app.exemple.fr", now: () => clock }, lead.id);
  const [draft] = await t.db.select().from(quotes).where(eq(quotes.leadId, lead.id));
  await validateQuote(t.db, { quoteId: draft.id, userId: ownerId, now: clock });
  await t.db.update(templates).set({ approvedAt: clock, approvedBy: ownerId }).where(eq(templates.key, "devis_envoi"));
  expect((await sendQuoteToClient(deps().messaging, { quoteId: draft.id, userId: ownerId })).status).toBe("envoye");
  const sentAt = await quoteSentAt(t.db, lead.id, draft.id);
  const [quote] = await t.db.select().from(quotes).where(eq(quotes.id, draft.id));
  return { quote, sentAt: sentAt! };
}

const at = (sentAt: Date, days: number, hours = 1) => new Date(sentAt.getTime() + days * DAY + hours * 3_600_000);

async function relanceMessages(quoteId: string) {
  return t.db.select().from(messages).where(like(messages.idempotencyKey, `relance:${quoteId}:%`));
}

async function setRelanceTemplatesApproved(on: boolean) {
  for (const key of ["relance_devis_1", "relance_devis_2", "relance_devis_3"]) {
    await t.db.update(templates).set({ approvedAt: on ? new Date() : null, approvedBy: on ? ownerId : null }).where(eq(templates.key, key));
  }
}

describe("calendrier des relances", () => {
  it("rien avant J+2 ; J+2 en file de validation (modèle non pré-approuvé), sans doublon au rejeu", async () => {
    const { quote, sentAt } = await sentQuote();
    clock = at(sentAt, 1);
    expect(await runQuoteFollowUp(deps(), quote.id)).toEqual({ status: "rien_a_faire" });
    clock = at(sentAt, 2);
    expect(await runQuoteFollowUp(deps(), quote.id)).toEqual({ status: "fait", stage: "j2" });
    expect(await runQuoteFollowUp(deps(), quote.id)).toEqual({ status: "rien_a_faire" });
    const sent = await relanceMessages(quote.id);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ idempotencyKey: followUpMessageKey(quote.id, "j2"), status: "en_attente_validation", templateKey: "relance_devis_1" });
    expect(telegram.sent.some((m) => m.text.includes("Validation requise"))).toBe(true);
  });

  it("modèles pré-approuvés : J+2, J+7, J+14 (+ dernier appel) partent, puis J+30 : perdue, sans réponse", async () => {
    await setRelanceTemplatesApproved(true);
    try {
      const { quote, sentAt } = await sentQuote();
      const sends: string[] = [];
      for (const [days, stage] of [[2, "j2"], [7, "j7"], [14, "j14"]] as const) {
        clock = at(sentAt, days);
        expect(await runQuoteFollowUp(deps(), quote.id)).toEqual({ status: "fait", stage });
        sends.push(email.sent.at(-1)!.subject);
      }
      expect(email.sent.map((m) => m.idempotencyKey).filter((k) => k.startsWith("relance:"))).toEqual(
        ["j2", "j7", "j14"].map((s) => followUpMessageKey(quote.id, s)),
      );
      expect(sends[2]).toContain("Dernier message");
      expect(telegram.sent.some((m) => m.text.includes("dernier appel"))).toBe(true);
      expect(await t.db.select().from(leadEvents).where(and(eq(leadEvents.leadId, quote.leadId), eq(leadEvents.type, "dernier_appel")))).toHaveLength(1);

      clock = at(sentAt, 30);
      expect(await runQuoteFollowUp(deps(), quote.id)).toEqual({ status: "fait", stage: "j30" });
      const [lead] = await t.db.select().from(leads).where(eq(leads.id, quote.leadId));
      expect(lead).toMatchObject({ status: "perdu", lossReason: "sans_reponse" });
      const [closed] = await t.db.select().from(quotes).where(eq(quotes.id, quote.id));
      expect(closed).toMatchObject({ status: "perdu", lossReason: "sans_reponse" });
      clock = at(sentAt, 31);
      expect((await runQuoteFollowUp(deps(), quote.id)).status).toMatch(/termine|arrete/);
    } finally {
      await setRelanceTemplatesApproved(false);
    }
  });

  it("agent rallumé tard : les étapes manquées sont sautées, seule la plus récente part", async () => {
    await setRelanceTemplatesApproved(true);
    try {
      const { quote, sentAt } = await sentQuote();
      clock = at(sentAt, 8);
      expect(await runQuoteFollowUp(deps(), quote.id)).toEqual({ status: "fait", stage: "j7" });
      expect((await relanceMessages(quote.id)).map((m) => m.idempotencyKey)).toEqual([followUpMessageKey(quote.id, "j7")]);
    } finally {
      await setRelanceTemplatesApproved(false);
    }
  });
});

describe("arrêt immédiat (critère d'acceptation)", () => {
  it("statut changé par une personne : plus aucune relance", async () => {
    const { quote, sentAt } = await sentQuote();
    await changeLeadStatus(t.db, { leadId: quote.leadId, to: "contacte", actorType: "humain", actorId: ownerId });
    clock = at(sentAt, 2);
    expect(await runQuoteFollowUp(deps(), quote.id)).toEqual({ status: "arrete", reason: "statut_change" });
    clock = at(sentAt, 30);
    expect(await runQuoteFollowUp(deps(), quote.id)).toEqual({ status: "arrete" });
    expect(await relanceMessages(quote.id)).toHaveLength(0);
    const [lead] = await t.db.select().from(leads).where(eq(leads.id, quote.leadId));
    expect(lead.status).toBe("contacte");
  });

  it("note d'appel ou réponse du client : arrêt", async () => {
    const called = await sentQuote();
    await addLeadNote(t.db, called.quote.leadId, "Client rappelé, il réfléchit.", ownerId);
    clock = at(called.sentAt, 2);
    expect(await runQuoteFollowUp(deps(), called.quote.id)).toEqual({ status: "arrete", reason: "appel" });

    const replied = await sentQuote();
    const [lead] = await t.db.select().from(leads).where(eq(leads.id, replied.quote.leadId));
    await t.db.insert(messages).values({ leadId: lead.id, contactId: lead.contactId, direction: "entrant", channel: "email", content: "Merci, je vous rappelle.", status: "recu" });
    clock = at(replied.sentAt, 7);
    expect(await runQuoteFollowUp(deps(), replied.quote.id)).toEqual({ status: "arrete", reason: "reponse_client" });
    expect(await relanceMessages(called.quote.id)).toHaveLength(0);
    expect(await relanceMessages(replied.quote.id)).toHaveLength(0);
  });

  it("agenda : un rendez-vous noté après l'envoi arrête les relances ; un rendez-vous à venir les suspend", async () => {
    const booked = await sentQuote();
    const owner = { id: ownerId, role: "proprietaire" as const };
    const visit = { kind: "visite" as const, title: "Visite", assigneeId: ownerId, place: null, notes: null };
    await createAppointment(t.db, owner, { ...visit, leadId: booked.quote.leadId, startsAt: at(booked.sentAt, 3), endsAt: at(booked.sentAt, 3, 2) });
    clock = at(booked.sentAt, 2);
    expect(await runQuoteFollowUp(deps(), booked.quote.id)).toEqual({ status: "arrete", reason: "rendez_vous" });

    // Visite calée avant l'envoi du devis (pas d'événement après l'envoi) : suspendu jusqu'au rendez-vous.
    const before = await sentQuote();
    await t.db.insert(appointments).values({ ...visit, leadId: before.quote.leadId, startsAt: at(before.sentAt, 3), endsAt: at(before.sentAt, 3, 2), createdBy: ownerId });
    clock = at(before.sentAt, 2);
    expect(await runQuoteFollowUp(deps(), before.quote.id)).toEqual({ status: "rendez_vous_prevu" });
    expect(await relanceMessages(before.quote.id)).toHaveLength(0);
    clock = at(before.sentAt, 7);
    expect((await runQuoteFollowUp(deps(), before.quote.id)).status).not.toBe("rendez_vous_prevu");
  });

  it("sans consentement enregistré : la relance est bloquée et les relances s'arrêtent", async () => {
    // Professionnel sans consentement : le devis peut lui répondre, mais une relance exige le consentement.
    const { quote, sentAt } = await sentQuote({ consentAt: null, consentText: null, type: "pro", companyName: "Boulangerie Test" });
    clock = at(sentAt, 2);
    expect(await runQuoteFollowUp(deps(), quote.id)).toEqual({ status: "arrete", reason: "consentement_absent" });
    expect(email.sent.filter((m) => m.idempotencyKey.startsWith("relance:"))).toHaveLength(0);
  });

  it("agent 3 éteint : rien n'est fait", async () => {
    const { quote, sentAt } = await sentQuote();
    const agents = await getSetting(t.db, "agents");
    await setSetting(t.db, "agents", { ...agents, agents: { ...agents.agents, relances: { ...agents.agents.relances, actif: false } } }, null);
    try {
      clock = at(sentAt, 2);
      expect(await runQuoteFollowUp(deps(), quote.id)).toEqual({ status: "agent_arrete" });
      expect(await relanceMessages(quote.id)).toHaveLength(0);
    } finally {
      await setSetting(t.db, "agents", agents, null);
    }
  });
});

describe("vérification horaire", () => {
  it("trouve les devis envoyés depuis 2 à 35 jours, et passe chacun dans une étape", async () => {
    const { quote, sentAt } = await sentQuote();
    clock = at(sentAt, 1);
    expect(await findQuotesToFollowUp({ db: t.db, now: () => clock })).not.toContain(quote.id);
    clock = at(sentAt, 3);
    expect(await findQuotesToFollowUp({ db: t.db, now: () => clock })).toContain(quote.id);
    const ran: string[] = [];
    const step: StepTools = {
      run: async (id, fn) => {
        ran.push(id);
        return fn();
      },
      sleepUntil: async () => {},
      sendEvent: async () => undefined,
    };
    await handleQuoteFollowUps({ step, deps: deps() });
    expect(ran[0]).toBe("trouver");
    expect(ran).toContain(`relance-${quote.id}`);
    clock = at(sentAt, 40);
    expect(await findQuotesToFollowUp({ db: t.db, now: () => clock })).not.toContain(quote.id);
  });
});
