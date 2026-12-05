/**
 * Phase 6 — purge RGPD mensuelle : prospects inactifs depuis 3 ans supprimés, clients avec un
 * devis numéroté anonymisés (numéro et montants gardés), candidatures et spams supprimés après un
 * mois, journaux de plus de 12 mois effacés ; contacts récents intacts ; échec du stockage sans
 * effacement ; notification sans nom.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agentRuns, approvals, contacts, jobs, leadEvents, leads, messages, quotes, users } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { handleRgpdPurge, type RgpdPurgeDeps } from "@/inngest/rgpd";
import type { StepTools } from "@/inngest/steps";
import { insertContact, insertLead, insertUser } from "@/lib/crm/test-fixtures";
import { createFakeTelegramClient } from "@/lib/notify";
import { readQuoteDocument } from "@/lib/quotes/document";
import {
  ANONYMOUS_CLIENT,
  findContactsToPurge,
  monthsBefore,
  purgeBatch,
  purgeOldLogs,
  type PurgeDeps,
} from "@/lib/rgpd/purge";
import { seedDefaultSettings } from "@/lib/settings";

const NOW = new Date("2026-12-05T03:00:00.000Z");
const OLD = new Date("2023-06-01T10:00:00.000Z");
const RECENT = new Date("2025-03-01T10:00:00.000Z");

let t: TestDb;
let removed: string[][];
let reports: Array<Record<string, unknown>>;

function deps(overrides: Partial<PurgeDeps> = {}): PurgeDeps {
  return {
    db: t.db,
    now: () => NOW,
    storage: {
      configured: true,
      remove: async (paths: string[]) => {
        removed.push(paths);
      },
    },
    report: (_err, context) => {
      reports.push(context);
    },
    ...overrides,
  };
}

beforeAll(async () => {
  t = await createTestDb();
  await seedDefaultSettings(t.db);
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  removed = [];
  reports = [];
  for (const table of [agentRuns, approvals, messages, contacts, users]) await t.db.delete(table);
});

async function oldContact(values: Partial<typeof contacts.$inferInsert> = {}) {
  return insertContact(t.db, {
    firstName: "Paul",
    lastName: "Martin",
    email: "paul.martin@example.fr",
    emailNormalized: `paul.${Math.random()}@example.fr`,
    phone: "06 39 98 00 01",
    addressRaw: "3 rue des Lilas, 77000 Melun",
    city: "Melun",
    citycode: "77288",
    consentAt: OLD,
    consentText: "J'accepte d'être recontacté",
    lastContactAt: OLD,
    createdAt: OLD,
    updatedAt: OLD,
    ...values,
  });
}

async function oldLead(contactId: string, values: Partial<typeof leads.$inferInsert> = {}) {
  return insertLead(t.db, {
    contactId,
    customerMessage: "Bonjour, je suis Paul, au 3 rue des Lilas.",
    rawPayload: { prenom: "Paul" },
    addressRaw: "3 rue des Lilas",
    city: "Melun",
    photos: ["leads/a/photo-1.jpg"],
    receivedAt: OLD,
    createdAt: OLD,
    updatedAt: OLD,
    ...values,
  });
}

/** Client ancien : demande signée, devis numéroté figé, intervention avec photos, messages, historique. */
async function oldClient() {
  const contact = await oldContact();
  const lead = await oldLead(contact.id, { status: "signe", closedAt: OLD, source: "meta_lead_ads", sourceRef: "1234567890123456", campaignId: "c-1" });
  const [quote] = await t.db
    .insert(quotes)
    .values({
      leadId: lead.id,
      version: 1,
      number: "D2023-0007",
      status: "envoye",
      inputs: {
        entree: { surfaceVitresM2: 40 },
        document: { version: 1, numero: "D2023-0007", client: { nom: "Paul Martin", societe: null, siret: null, adresseIntervention: "3 rue des Lilas, 77000 Melun" } },
      },
      lines: [{ libelle: "Vitres", montantCents: 18_000 }],
      totalHtCents: 18_000,
      computedHtCents: 16_000,
      finalHtCents: 18_000,
      modificationReason: "Accès difficile",
      coverMessage: "Bonjour Paul, voici votre devis.",
      validatedAt: OLD,
      createdAt: OLD,
      updatedAt: OLD,
    })
    .returning();
  await t.db.insert(jobs).values({
    leadId: lead.id,
    quoteId: quote.id,
    scheduledAt: OLD,
    status: "termine",
    completedAt: OLD,
    photosBefore: ["jobs/j/avant.jpg"],
    photosAfter: ["jobs/j/apres.jpg"],
    photoReuseConsent: true,
    createdAt: OLD,
    updatedAt: OLD,
  });
  await t.db.insert(messages).values({ leadId: lead.id, contactId: contact.id, direction: "sortant", channel: "email", content: "Bonjour Paul", status: "envoye", createdAt: OLD });
  await t.db.insert(leadEvents).values({ leadId: lead.id, type: "note_appel", data: { note: "Paul rappelle lundi" }, actorType: "systeme", createdAt: OLD });
  await t.db.insert(agentRuns).values({ agent: "collecte", step: "extraction", leadId: lead.id, status: "ok", input: { texte: "Paul" }, createdAt: new Date("2026-06-01T00:00:00Z") });
  return { contact, lead, quote };
}

describe("choix des contacts à purger", () => {
  it("prospect inactif → supprimer ; client avec devis numéroté → anonymiser ; récent → rien", async () => {
    const prospect = await oldContact();
    await oldLead(prospect.id, { status: "perdu", lossReason: "prix", closedAt: OLD });
    const client = await oldClient();
    const recent = await oldContact({ lastContactAt: RECENT });
    await oldLead(recent.id);
    // Ancien, mais un message reçu récemment : l'activité la plus récente compte.
    const recentMessage = await oldContact();
    const l = await oldLead(recentMessage.id);
    await t.db.insert(messages).values({ leadId: l.id, direction: "entrant", channel: "sms", content: "Toujours intéressé", status: "recu", createdAt: RECENT });
    // Ancien, mais une intervention prévue récemment.
    const recentJob = await oldContact();
    const l2 = await oldLead(recentJob.id);
    await t.db.insert(jobs).values({ leadId: l2.id, scheduledAt: RECENT, createdAt: OLD, updatedAt: OLD });

    const candidates = await findContactsToPurge(deps());
    expect(candidates).toHaveLength(2);
    expect(candidates).toEqual(
      expect.arrayContaining([
        { contactId: prospect.id, action: "supprimer", reason: "inactif" },
        { contactId: client.contact.id, action: "anonymiser", reason: "inactif" },
      ]),
    );
  });

  it("candidatures et spams : supprimés un mois après le rejet, pas avant ; demande mêlée : gardée", async () => {
    const candidate = await insertContact(t.db, { firstName: "Léa" });
    await insertLead(t.db, { contactId: candidate.id, status: "rejete", rejectionReason: "candidature", closedAt: new Date("2026-10-20T00:00:00Z") });
    const freshSpam = await insertContact(t.db, { firstName: "Spam" });
    await insertLead(t.db, { contactId: freshSpam.id, status: "rejete", rejectionReason: "spam", closedAt: new Date("2026-11-20T00:00:00Z") });
    const mixed = await insertContact(t.db, { firstName: "Max" });
    await insertLead(t.db, { contactId: mixed.id, status: "rejete", rejectionReason: "candidature", closedAt: new Date("2026-09-01T00:00:00Z") });
    await insertLead(t.db, { contactId: mixed.id, status: "qualifie" });
    const outOfZone = await insertContact(t.db, { firstName: "Hors" });
    await insertLead(t.db, { contactId: outOfZone.id, status: "rejete", rejectionReason: "hors_zone", closedAt: new Date("2026-09-01T00:00:00Z") });

    expect(await findContactsToPurge(deps())).toEqual([{ contactId: candidate.id, action: "supprimer", reason: "indesirable" }]);
    const result = await purgeBatch(deps());
    expect(result).toEqual({ counts: { supprimes: 0, anonymises: 0, indesirables: 1, echecs: 0 }, failed: [], more: false });
    expect(await t.db.select().from(contacts).where(eq(contacts.id, candidate.id))).toEqual([]);
    expect(await t.db.select({ id: contacts.id }).from(contacts)).toHaveLength(3);
  });
});

describe("purge", () => {
  it("anonymise un client : plus rien d'identifiant, numéro et montants gardés, photos retirées ; rejouable", async () => {
    const { contact, lead, quote } = await oldClient();
    const result = await purgeBatch(deps());
    expect(result.counts).toEqual({ supprimes: 0, anonymises: 1, indesirables: 0, echecs: 0 });
    expect(removed.flat().sort()).toEqual(["jobs/j/apres.jpg", "jobs/j/avant.jpg", "leads/a/photo-1.jpg"]);

    const [c] = await t.db.select().from(contacts).where(eq(contacts.id, contact.id));
    expect(c).toMatchObject({ firstName: null, lastName: null, email: null, emailNormalized: null, phone: null, addressRaw: null, consentText: null, city: "Melun", anonymizedAt: NOW });
    const [l] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
    expect(l).toMatchObject({ status: "signe", campaignId: "c-1", customerMessage: null, rawPayload: {}, addressRaw: null, photos: [], sourceRef: `anonyme:${lead.id}` });
    const [q] = await t.db.select().from(quotes).where(eq(quotes.id, quote.id));
    expect(q).toMatchObject({ number: "D2023-0007", totalHtCents: 18_000, computedHtCents: 16_000, finalHtCents: 18_000, modificationReason: "Accès difficile", coverMessage: null });
    expect((q.inputs as { document: { client: unknown } }).document.client).toEqual(ANONYMOUS_CLIENT);
    expect(readQuoteDocument(q)).toBeNull(); // document partiel ici : aucune erreur, simplement plus de PDF
    const [j] = await t.db.select().from(jobs).where(eq(jobs.leadId, lead.id));
    expect(j).toMatchObject({ status: "termine", photosBefore: [], photosAfter: [], photoReuseConsent: false });
    expect(await t.db.select().from(messages)).toEqual([]);
    expect(await t.db.select().from(leadEvents).where(eq(leadEvents.leadId, lead.id))).toEqual([]);
    expect(await t.db.select().from(agentRuns)).toEqual([]);
    expect(JSON.stringify(await t.db.select().from(contacts))).not.toMatch(/Paul|Martin|Lilas|06 39/);
    expect(JSON.stringify(await t.db.select().from(quotes))).not.toMatch(/Paul|Martin|Lilas/);

    expect(await findContactsToPurge(deps())).toEqual([]);
    expect((await purgeBatch(deps())).counts.anonymises).toBe(0);
  });

  it("prospect supprimé entièrement ; stockage en panne → rien effacé, écarté du passage, signalé", async () => {
    const prospect = await oldContact();
    await oldLead(prospect.id);
    const failing = deps({
      storage: {
        configured: true,
        remove: async () => {
          throw new Error("stockage indisponible");
        },
      },
    });
    const failed = await purgeBatch(failing);
    expect(failed).toEqual({ counts: { supprimes: 0, anonymises: 0, indesirables: 0, echecs: 1 }, failed: [prospect.id], more: false });
    expect(await t.db.select({ id: contacts.id }).from(contacts)).toHaveLength(1);
    expect(reports[0]).toMatchObject({ contactId: prospect.id });
    expect(await findContactsToPurge(deps(), { exclude: [prospect.id] })).toEqual([]);

    const ok = await purgeBatch(deps());
    expect(ok.counts.supprimes).toBe(1);
    expect(await t.db.select().from(contacts)).toEqual([]);
    expect(await t.db.select().from(leads)).toEqual([]);
  });

  it("journaux : exécutions et messages internes de plus de 12 mois effacés, le reste gardé", async () => {
    const contact = await insertContact(t.db);
    await t.db.insert(agentRuns).values([
      { agent: "collecte", step: "extraction", status: "ok", createdAt: new Date("2025-11-30T00:00:00Z") },
      { agent: "collecte", step: "extraction", status: "ok", createdAt: new Date("2025-12-10T00:00:00Z") },
    ]);
    await t.db.insert(messages).values([
      { direction: "sortant", channel: "email", content: "Récapitulatif", status: "envoye", sentBy: "recap_matin", createdAt: new Date("2025-11-01T00:00:00Z") },
      { direction: "sortant", channel: "email", content: "Récapitulatif", status: "envoye", sentBy: "recap_matin", createdAt: new Date("2026-11-01T00:00:00Z") },
      { contactId: contact.id, direction: "sortant", channel: "email", content: "Message client", status: "envoye", createdAt: new Date("2025-01-01T00:00:00Z") },
    ]);
    expect(monthsBefore(NOW, 12).toISOString()).toBe("2025-12-05T03:00:00.000Z");
    expect(await purgeOldLogs(t.db, NOW)).toEqual({ agentRuns: 1, messages: 1 });
    expect(await t.db.select().from(agentRuns)).toHaveLength(1);
    expect(await t.db.select().from(messages)).toHaveLength(2);
  });

  it("fonction mensuelle : lots, journaux, notification avec un nombre et sans nom", async () => {
    await oldClient();
    const prospect = await oldContact();
    await oldLead(prospect.id);
    const owner = await insertUser(t.db, { role: "proprietaire", telegramChatId: "42" });
    const telegram = createFakeTelegramClient();
    const ran: string[] = [];
    const step: StepTools = {
      run: async (id, fn) => {
        ran.push(id);
        return fn();
      },
      sleepUntil: async () => {},
      sendEvent: async () => {},
    };
    const full: RgpdPurgeDeps = { ...deps(), telegram, appUrl: "https://app.exemple.fr" };
    const result = await handleRgpdPurge({ step, deps: full });
    expect(result).toEqual({ supprimes: 1, anonymises: 1, indesirables: 0, echecs: 0, journaux: { agentRuns: 0, messages: 0 } });
    expect(ran).toEqual(["lot-0", "journaux", "notifier"]);
    expect(telegram.sent).toHaveLength(1);
    expect(telegram.sent[0].chatId).toBe(owner.telegramChatId);
    expect(telegram.sent[0].text).toContain("Nombre : 2");
    expect(telegram.sent[0].text).not.toMatch(/Paul|Martin|Melun/);

    // Rien à purger : pas de notification.
    ran.length = 0;
    await handleRgpdPurge({ step, deps: full });
    expect(ran).toEqual(["lot-0", "journaux"]);
    expect(telegram.sent).toHaveLength(1);
  });
});
