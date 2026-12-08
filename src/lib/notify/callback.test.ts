/**
 * Alerte de rappel : décision, canal (WhatsApp puis Telegram en secours), contenu minimal,
 * relances aux heures d'appel, arrêt dès que quelqu'un a rappelé, une seule alerte par demande.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { leadEvents, leads, users } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { ingestIncomingLead, LEAD_EVENT_TYPES, recordLeadEvent } from "@/lib/crm";
import { makeIncomingLead } from "@/lib/crm/test-fixtures";
import { SETTINGS_DEFAULTS, setSetting } from "@/lib/settings";
import { handleCallbackAlert } from "@/inngest/callback";
import type { StepTools } from "@/inngest/steps";
import { CALLBACK_EVENT_TYPE, isCalledBack, planCallbackAlert, sendCallbackAlert, whatsappRecipient, type CallbackDeps } from "./callback";
import { createFakeTelegramClient, type FakeTelegramClient } from "./telegram";
import { createFakeWhatsAppClient, type FakeWhatsAppClient } from "./whatsapp";

const APP_URL = "https://crm.exemple.fr";
// 10 h à Paris (dans la plage d'appel 08:30–20:00 par défaut).
const RECEIVED = new Date("2026-12-07T09:00:00Z");

let t: TestDb;
let now = RECEIVED;
let whatsapp: FakeWhatsAppClient;
let telegram: FakeTelegramClient;
const ownerId = randomUUID();

function deps(): CallbackDeps {
  return { db: t.db, whatsapp, telegram, appUrl: APP_URL, now: () => now };
}

async function newLead(overrides: Parameters<typeof makeIncomingLead>[0] = {}): Promise<string> {
  const result = await ingestIncomingLead(
    t.db,
    makeIncomingLead({
      source: "site",
      receivedAt: RECEIVED,
      contact: { firstName: "Camille", lastName: "Martin", email: `c${randomUUID()}@exemple.fr`, phone: "06 98 76 54 32", address: "5 rue de la Forêt", postcode: "77300", city: "Fontainebleau" },
      known: { service: "vitres", quantity: 8 },
      meta: undefined,
      ...overrides,
    }),
  );
  return result.lead.id;
}

async function events(leadId: string) {
  return t.db.select().from(leadEvents).where(eq(leadEvents.leadId, leadId));
}

beforeAll(async () => {
  t = await createTestDb();
  await t.db.insert(users).values({ id: ownerId, email: "patron@exemple.fr", role: "proprietaire", phone: "06 11 22 33 44", telegramChatId: "1001" });
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  now = RECEIVED;
  whatsapp = createFakeWhatsAppClient(true);
  telegram = createFakeTelegramClient();
  await setSetting(t.db, "notifications", structuredClone(SETTINGS_DEFAULTS.notifications), null);
  await t.db.update(users).set({ phone: "06 11 22 33 44", telegramChatId: "1001", active: true }).where(eq(users.id, ownerId));
});

describe("décision", () => {
  it("alerte pour une demande du site ou de Meta, avec les relances réglées", async () => {
    const leadId = await newLead();
    expect(await planCallbackAlert(t.db, leadId)).toEqual({ send: true, receivedAt: RECEIVED.toISOString(), relances: [5, 15] });
    const meta = await newLead({ source: "meta_lead_ads" });
    expect((await planCallbackAlert(t.db, meta)).send).toBe(true);
  });

  it("pas d'alerte pour une demande saisie à la main, une alerte désactivée ou déjà partie", async () => {
    expect(await planCallbackAlert(t.db, await newLead({ source: "direct" }))).toEqual({ send: false, reason: "saisie_manuelle" });
    expect(await planCallbackAlert(t.db, randomUUID())).toEqual({ send: false, reason: "introuvable" });
    const leadId = await newLead();
    await sendCallbackAlert(deps(), { leadId, kind: "alerte" });
    expect(await planCallbackAlert(t.db, leadId)).toEqual({ send: false, reason: "deja_alertee" });
    await setSetting(t.db, "notifications", { ...SETTINGS_DEFAULTS.notifications, alerteRappelActive: false }, null);
    expect(await planCallbackAlert(t.db, await newLead())).toEqual({ send: false, reason: "desactivee" });
  });

  it("« rappelé » : statut Contacté ou au-delà, demande close, ou note d'appel", async () => {
    const leadId = await newLead();
    expect(await isCalledBack(t.db, leadId)).toBe(false);
    await t.db.update(leads).set({ status: "qualifie" }).where(eq(leads.id, leadId));
    expect(await isCalledBack(t.db, leadId)).toBe(false);
    await recordLeadEvent(t.db, { leadId, type: LEAD_EVENT_TYPES.noteAppel, actorType: "humain", data: { note: "Rappelé, RDV jeudi" } });
    expect(await isCalledBack(t.db, leadId)).toBe(true);
    const other = await newLead();
    await t.db.update(leads).set({ status: "contacte" }).where(eq(leads.id, other));
    expect(await isCalledBack(t.db, other)).toBe(true);
  });
});

describe("envoi", () => {
  it("WhatsApp : modèle, prénom, prestation, commune et lien vers la fiche ; jamais le téléphone ni l'adresse", async () => {
    const leadId = await newLead();
    expect(await sendCallbackAlert(deps(), { leadId, kind: "alerte" })).toEqual({ status: "envoyee", whatsapp: 1, telegram: 0, echecs: 0, sansCanal: 0 });
    expect(whatsapp.sent).toEqual([
      {
        to: "33611223344",
        template: "alerte_nouvelle_demande",
        language: "fr",
        bodyParams: ["Camille", "Lavage de vitres (logement)", "Fontainebleau"],
        urlSuffix: leadId,
      },
    ]);
    const all = JSON.stringify(whatsapp.sent);
    expect(all).not.toMatch(/0698765432|98 76|Forêt|@exemple/);
    expect(telegram.sent).toEqual([]);
    // Historique de la fiche : « Équipe prévenue », sans coordonnée.
    const recorded = (await events(leadId)).filter((e) => e.type === CALLBACK_EVENT_TYPE);
    expect(recorded.map((e) => e.data)).toEqual([{ alerte: "alerte", whatsapp: 1, telegram: 0, echecs: 0, sansCanal: 0 }]);
  });

  it("demande assignée à une assistante : elle reçoit l'alerte en plus du propriétaire ; inactive, elle ne la reçoit pas", async () => {
    const assistantId = randomUUID();
    await t.db.insert(users).values({ id: assistantId, email: `assistante-${assistantId}@exemple.fr`, role: "employe", phone: "06 10 00 00 02" });
    const other = randomUUID();
    await t.db.insert(users).values({ id: other, email: `autre-${other}@exemple.fr`, role: "employe", phone: "06 10 00 00 03" });

    const leadId = await newLead();
    await t.db.update(leads).set({ assignedTo: assistantId }).where(eq(leads.id, leadId));
    expect(await sendCallbackAlert(deps(), { leadId, kind: "alerte" })).toMatchObject({ status: "envoyee", whatsapp: 2 });
    // Le propriétaire et l'assistante ; jamais un autre employé.
    expect(whatsapp.sent.map((m) => m.to).sort()).toEqual(["33610000002", "33611223344"]);

    whatsapp.sent.length = 0;
    await t.db.update(users).set({ active: false }).where(eq(users.id, assistantId));
    const second = await newLead();
    await t.db.update(leads).set({ assignedTo: assistantId }).where(eq(leads.id, second));
    expect(await sendCallbackAlert(deps(), { leadId: second, kind: "alerte" })).toMatchObject({ whatsapp: 1 });
    expect(whatsapp.sent.map((m) => m.to)).toEqual(["33611223344"]);
  });

  it("Telegram en secours : WhatsApp en échec, non configuré, ou propriétaire sans numéro", async () => {
    whatsapp.failNext = 1;
    const a = await newLead();
    expect(await sendCallbackAlert(deps(), { leadId: a, kind: "alerte" })).toMatchObject({ whatsapp: 0, telegram: 1, echecs: 0 });
    expect(telegram.sent[0].text).toBe(
      ["Nouvelle demande : rappelez dans les 5 minutes", "Prénom : Camille", "Service : Lavage de vitres (logement)", "Ville : Fontainebleau", `${APP_URL}/leads/${a}`].join("\n"),
    );

    whatsapp = createFakeWhatsAppClient(false);
    const b = await newLead();
    expect(await sendCallbackAlert(deps(), { leadId: b, kind: "alerte" })).toMatchObject({ whatsapp: 0, telegram: 1 });

    whatsapp = createFakeWhatsAppClient(true);
    await t.db.update(users).set({ phone: null }).where(eq(users.id, ownerId));
    const c = await newLead();
    expect(await sendCallbackAlert(deps(), { leadId: c, kind: "alerte" })).toMatchObject({ whatsapp: 0, telegram: 1 });
  });

  it("aucun canal : compté, et un modèle vide désactive WhatsApp", async () => {
    await setSetting(t.db, "notifications", { ...SETTINGS_DEFAULTS.notifications, telegramActif: false, whatsappModeleAlerte: "" }, null);
    const leadId = await newLead();
    expect(await sendCallbackAlert(deps(), { leadId, kind: "alerte" })).toEqual({ status: "envoyee", whatsapp: 0, telegram: 0, echecs: 0, sansCanal: 1 });
    expect(whatsapp.sent).toEqual([]);
  });

  it("WhatsApp et Telegram en échec : compté comme échec", async () => {
    whatsapp.failNext = 1;
    telegram.failFor.add("1001");
    const leadId = await newLead();
    expect(await sendCallbackAlert(deps(), { leadId, kind: "alerte" })).toMatchObject({ whatsapp: 0, telegram: 0, echecs: 1 });
  });

  it("une seule alerte par demande", async () => {
    const leadId = await newLead();
    await sendCallbackAlert(deps(), { leadId, kind: "alerte" });
    expect((await sendCallbackAlert(deps(), { leadId, kind: "alerte" })).status).toBe("deja_envoyee");
    expect(whatsapp.sent).toHaveLength(1);
  });

  it("relance : minutes écoulées, rien si déjà rappelé, rien hors des heures d'appel", async () => {
    const leadId = await newLead();
    now = new Date(RECEIVED.getTime() + 5 * 60_000);
    expect((await sendCallbackAlert(deps(), { leadId, kind: "relance", minutes: 5 })).status).toBe("envoyee");
    expect(whatsapp.sent[0]).toMatchObject({ template: "relance_rappel", bodyParams: ["Camille", "Lavage de vitres (logement)", "Fontainebleau", "5"] });
    // Même relance rejouée : rien de plus.
    expect((await sendCallbackAlert(deps(), { leadId, kind: "relance", minutes: 5 })).status).toBe("deja_envoyee");

    const night = await newLead();
    now = new Date("2026-12-07T22:30:00Z"); // 23 h 30 à Paris
    expect((await sendCallbackAlert(deps(), { leadId: night, kind: "relance", minutes: 15 })).status).toBe("hors_heures");

    await t.db.update(leads).set({ status: "contacte" }).where(eq(leads.id, leadId));
    now = new Date(RECEIVED.getTime() + 15 * 60_000);
    expect((await sendCallbackAlert(deps(), { leadId, kind: "relance", minutes: 15 })).status).toBe("deja_rappele");
    expect(whatsapp.sent).toHaveLength(1);
  });

  it("numéro WhatsApp d'un propriétaire : format international, chiffres seulement", () => {
    expect(whatsappRecipient("06 11 22 33 44")).toBe("33611223344");
    expect(whatsappRecipient("+33 6 11 22 33 44")).toBe("33611223344");
    expect(whatsappRecipient("12")).toBeNull();
    expect(whatsappRecipient(null)).toBeNull();
  });
});

describe("orchestration (fonction Inngest)", () => {
  function fakeStep() {
    const ran: string[] = [];
    const sleeps: Array<{ id: string; until: string }> = [];
    const step: StepTools = {
      async run<T>(id: string, fn: () => Promise<T>) {
        ran.push(id);
        return JSON.parse(JSON.stringify(await fn())) as T;
      },
      async sleepUntil(id, until) {
        sleeps.push({ id, until });
        if (Date.parse(until) > now.getTime()) now = new Date(until);
      },
      async sendEvent() {
        return {};
      },
    };
    return { step, ran, sleeps };
  }

  it("alerte, puis relances à +5 et +15 minutes après la réception", async () => {
    const leadId = await newLead();
    const s = fakeStep();
    const result = await handleCallbackAlert({ leadId, step: s.step, deps: deps() });
    expect(s.ran).toEqual(["plan", "alerte", "relance-5-min", "relance-15-min"]);
    expect(s.sleeps).toEqual([
      { id: "attente-5-min", until: "2026-12-07T09:05:00.000Z" },
      { id: "attente-15-min", until: "2026-12-07T09:15:00.000Z" },
    ]);
    expect(result.envois.map((e) => [e.etape, e.status])).toEqual([
      ["alerte", "envoyee"],
      ["relance-5-min", "envoyee"],
      ["relance-15-min", "envoyee"],
    ]);
    expect(whatsapp.sent.map((m) => m.template)).toEqual(["alerte_nouvelle_demande", "relance_rappel", "relance_rappel"]);
  });

  it("s'arrête dès que quelqu'un a rappelé", async () => {
    const leadId = await newLead();
    const s = fakeStep();
    const step: StepTools = {
      ...s.step,
      async sleepUntil(id, until) {
        await s.step.sleepUntil(id, until);
        // Rappel fait pendant la première attente.
        await recordLeadEvent(t.db, { leadId, type: LEAD_EVENT_TYPES.noteAppel, actorType: "humain", data: {} });
      },
    };
    const result = await handleCallbackAlert({ leadId, step, deps: deps() });
    expect(result.envois.map((e) => e.status)).toEqual(["envoyee", "deja_rappele"]);
    expect(s.ran).not.toContain("relance-15-min");
  });

  it("réémission de l'événement : aucune deuxième alerte", async () => {
    const leadId = await newLead();
    await handleCallbackAlert({ leadId, step: fakeStep().step, deps: deps() });
    const again = await handleCallbackAlert({ leadId, step: fakeStep().step, deps: deps() });
    expect(again).toEqual({ plan: { send: false, reason: "deja_alertee" }, envois: [] });
  });
});
