/**
 * Droits RGPD : export complet d'un contact, effacement sans reste (sauf les empreintes
 * d'opposition), autres contacts intacts, ordre stockage puis base.
 */
import { randomUUID } from "node:crypto";
import { count, eq, inArray } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  agentRuns,
  approvals,
  capiEvents,
  contacts,
  jobs,
  leadEvents,
  leads,
  messages,
  optOuts,
  quotes,
  users,
} from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import type { CurrentUser } from "@/lib/auth/types";
import { insertContact, insertLead } from "@/lib/crm/test-fixtures";
import {
  DELETE_CONFIRMATION_WORD,
  ERASE_MESSAGES,
  RGPD_EXPORT_FORMAT,
  deleteContactData,
  eraseContact,
  exportContactData,
  exportFileName,
  summarizeContactData,
  type EraseDeps,
} from "./index";

let t: TestDb;
const owner: Pick<CurrentUser, "id" | "role"> = { id: randomUUID(), role: "proprietaire" };
const employee: Pick<CurrentUser, "id" | "role"> = { id: randomUUID(), role: "employe" };
const NOW = new Date("2026-12-05T10:00:00.000Z");

beforeAll(async () => {
  t = await createTestDb();
  await t.db.insert(users).values([
    { id: owner.id, email: "patron@exemple.fr", role: "proprietaire" },
    { id: employee.id, email: "employe@exemple.fr", role: "employe" },
  ]);
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  for (const table of [agentRuns, approvals, messages, optOuts, contacts]) await t.db.delete(table);
});

/** Un contact avec deux demandes et une trace dans chaque table. */
async function seedPerson(label: string) {
  const contact = await insertContact(t.db, {
    firstName: label,
    lastName: "Durand",
    email: `${label.toLowerCase()}@example.fr`,
    emailNormalized: `${label.toLowerCase()}@example.fr`,
    phoneE164: "+33639980001",
    consentAt: NOW,
    consentText: "J'accepte d'être recontacté.",
  });
  const lead1 = await insertLead(t.db, {
    contactId: contact.id,
    customerMessage: `Message de ${label}`,
    photos: [`site/${label}/a.jpg`, `site/${label}/b.png`],
    receivedAt: new Date("2026-11-01T09:00:00Z"),
  });
  const lead2 = await insertLead(t.db, { contactId: contact.id, receivedAt: new Date("2026-11-20T09:00:00Z") });

  await t.db.insert(leadEvents).values([
    { leadId: lead1.id, type: "recu", actorType: "systeme" },
    { leadId: lead1.id, type: "note_appel", data: { note: `Appel avec ${label}` }, actorType: "humain", actorId: owner.id },
    { leadId: lead2.id, type: "recu", actorType: "agent", actorId: "collecte" },
  ]);
  const [message] = await t.db
    .insert(messages)
    .values({ leadId: lead1.id, contactId: contact.id, direction: "sortant", channel: "email", recipient: contact.email, content: `Bonjour ${label}`, status: "en_attente_validation" })
    .returning();
  // Message rattaché au contact seulement (sans demande).
  const [loose] = await t.db
    .insert(messages)
    .values({ contactId: contact.id, direction: "entrant", channel: "sms", recipient: "+33639980001", content: `STOP ${label}`, status: "recu" })
    .returning();
  // Validation liée au message par son identifiant (sans lead_id) : doit partir aussi.
  await t.db.insert(approvals).values([
    { type: "message", objectType: "message", objectId: message.id, leadId: lead1.id, summary: "Accusé", proposedBy: "collecte", preview: { texte: `Bonjour ${label}` } },
    { type: "message", objectType: "message", objectId: loose.id, summary: "Réponse", proposedBy: "collecte" },
  ]);
  await t.db.insert(agentRuns).values([
    { agent: "collecte", step: "extraction", leadId: lead1.id, input: { texte: `Message de ${label}` }, status: "ok" },
    { agent: "collecte", step: "extraction", leadId: lead2.id, status: "erreur" },
  ]);
  const [quote] = await t.db.insert(quotes).values({ leadId: lead1.id, version: 1, inputs: {}, pdfPath: `devis/${label}.pdf` }).returning();
  await t.db.insert(approvals).values({ type: "devis", objectType: "quote", objectId: quote.id, summary: "Devis", proposedBy: "devis" });
  await t.db.insert(jobs).values({ leadId: lead1.id, quoteId: quote.id, photosBefore: [`jobs/${label}/avant.jpg`], photosAfter: [`site/${label}/a.jpg`] });
  await t.db.insert(capiEvents).values({ leadId: lead1.id, metaLeadId: "123", stage: "qualifie" });
  return { contact, lead1, lead2, message, loose, quote };
}

async function rows(table: PgTable) {
  const [row] = await t.db.select({ n: count() }).from(table);
  return Number(row.n);
}

function fakeStorage(opts: { configured?: boolean; fail?: boolean } = {}) {
  const calls: Array<{ paths: string[]; contactStillThere: boolean }> = [];
  const reports: Array<Record<string, unknown>> = [];
  let watched: string | null = null;
  const deps: EraseDeps = {
    db: t.db,
    storage: {
      configured: opts.configured ?? true,
      async remove(paths) {
        const [found] = watched ? await t.db.select({ id: contacts.id }).from(contacts).where(eq(contacts.id, watched)) : [];
        calls.push({ paths, contactStillThere: Boolean(found) });
        if (opts.fail) throw new Error("Bucket not found");
      },
    },
    report: (_err, context) => reports.push(context),
  };
  return { deps, calls, reports, watch: (id: string) => (watched = id) };
}

describe("exportContactData", () => {
  it("rassemble contact, demandes, historique, devis, interventions et messages ; rien des autres", async () => {
    const a = await seedPerson("Alice");
    await seedPerson("Bruno");
    const data = await exportContactData(t.db, a.contact.id, NOW);
    expect(data).not.toBeNull();
    if (!data) return;

    expect(data.format).toBe(RGPD_EXPORT_FORMAT);
    expect(data.exportedAt).toBe(NOW.toISOString());
    expect(data.contact.email).toBe("alice@example.fr");
    expect(data.contact.consentAt).toBe(NOW.toISOString());
    expect(data.demandes.map((d) => d.demande.id)).toEqual([a.lead1.id, a.lead2.id]);
    expect(data.demandes[0].historique).toHaveLength(2);
    expect(data.demandes[1].historique).toHaveLength(1);
    expect(data.demandes[0].devis).toHaveLength(1);
    expect(data.demandes[0].interventions).toHaveLength(1);
    expect(data.messages.map((m) => m.id).sort()).toEqual([a.message.id, a.loose.id].sort());

    // L'identifiant interne de l'employé n'est pas exporté ; celui d'un agent l'est.
    const note = data.demandes[0].historique.find((e) => e.type === "note_appel");
    expect(note?.actorId).toBeNull();
    expect(note?.data).toEqual({ note: "Appel avec Alice" });
    expect(data.demandes[1].historique[0].actorId).toBe("collecte");

    const text = JSON.stringify(data);
    expect(text).not.toContain("Bruno");
    expect(JSON.parse(text)).toEqual(data);
  });

  it("contact sans demande, contact inconnu", async () => {
    const lonely = await insertContact(t.db, { firstName: "Seul" });
    const data = await exportContactData(t.db, lonely.id, NOW);
    expect(data?.demandes).toEqual([]);
    expect(data?.messages).toEqual([]);
    expect(await exportContactData(t.db, randomUUID(), NOW)).toBeNull();
  });

  it("nom de fichier sans donnée personnelle", () => {
    expect(exportFileName("1234abcd-0000-4000-8000-000000000000", NOW)).toBe("export-rgpd-2026-12-05-1234abcd.json");
  });
});

describe("deleteContactData", () => {
  it("ne laisse rien du contact, garde les empreintes d'opposition, ne touche pas aux autres", async () => {
    const a = await seedPerson("Alice");
    const b = await seedPerson("Bruno");
    await t.db.update(leads).set({ duplicateOfLeadId: a.lead1.id }).where(eq(leads.id, b.lead2.id));
    await t.db.insert(optOuts).values({ kind: "email", valueHash: "a".repeat(64), source: "lien_desinscription" });
    const before = {
      contacts: await rows(contacts),
      leads: await rows(leads),
      events: await rows(leadEvents),
      messages: await rows(messages),
      approvals: await rows(approvals),
      runs: await rows(agentRuns),
      quotes: await rows(quotes),
      jobs: await rows(jobs),
      capi: await rows(capiEvents),
    };

    expect(await summarizeContactData(t.db, a.contact.id)).toEqual({ leads: 2, messages: 2, quotes: 1, jobs: 1, photos: 3 });
    const result = await deleteContactData(t.db, a.contact.id);
    expect(result).not.toBeNull();
    expect(result?.deleted).toEqual({ leads: 2, events: 3, messages: 2, approvals: 3, agentRuns: 2, quotes: 1, jobs: 1 });
    expect(result?.photoPaths.sort()).toEqual(["jobs/Alice/avant.jpg", "site/Alice/a.jpg", "site/Alice/b.png"]);
    expect(result?.documentPaths).toEqual(["devis/Alice.pdf"]);

    const leadIds = [a.lead1.id, a.lead2.id];
    expect(await t.db.select().from(contacts).where(eq(contacts.id, a.contact.id))).toEqual([]);
    expect(await t.db.select().from(leads).where(inArray(leads.id, leadIds))).toEqual([]);
    expect(await t.db.select().from(leadEvents).where(inArray(leadEvents.leadId, leadIds))).toEqual([]);
    expect(await t.db.select().from(messages).where(inArray(messages.id, [a.message.id, a.loose.id]))).toEqual([]);
    expect(await t.db.select().from(approvals).where(inArray(approvals.objectId, [a.message.id, a.loose.id, a.quote.id]))).toEqual([]);
    expect(await t.db.select().from(agentRuns).where(inArray(agentRuns.leadId, leadIds))).toEqual([]);
    expect(await t.db.select().from(quotes).where(inArray(quotes.leadId, leadIds))).toEqual([]);
    expect(await t.db.select().from(jobs).where(inArray(jobs.leadId, leadIds))).toEqual([]);
    expect(await t.db.select().from(capiEvents).where(inArray(capiEvents.leadId, leadIds))).toEqual([]);

    // Aucun texte de la personne ne subsiste nulle part (journaux IA compris).
    const leftovers = JSON.stringify(
      await Promise.all([leads, leadEvents, messages, approvals, agentRuns].map((table) => t.db.select().from(table))),
    );
    expect(leftovers).not.toContain("Alice");

    // Bruno est intact ; seule sa marque de doublon vers une demande effacée est retirée.
    expect({
      contacts: await rows(contacts),
      leads: await rows(leads),
      events: await rows(leadEvents),
      messages: await rows(messages),
      approvals: await rows(approvals),
      runs: await rows(agentRuns),
      quotes: await rows(quotes),
      jobs: await rows(jobs),
      capi: await rows(capiEvents),
    }).toEqual({
      contacts: before.contacts - 1,
      leads: before.leads - 2,
      events: before.events - 3,
      messages: before.messages - 2,
      approvals: before.approvals - 3,
      runs: before.runs - 2,
      quotes: before.quotes - 1,
      jobs: before.jobs - 1,
      capi: before.capi - 1,
    });
    const [bLead] = await t.db.select().from(leads).where(eq(leads.id, b.lead2.id));
    expect(bLead.duplicateOfLeadId).toBeNull();
    expect(await rows(optOuts)).toBe(1);

    // Rejouable : déjà effacé => null.
    expect(await deleteContactData(t.db, a.contact.id)).toBeNull();
  });
});

describe("eraseContact", () => {
  it("refusé à un employé et sans la confirmation exacte : rien n'est effacé", async () => {
    const a = await seedPerson("Alice");
    const { deps, calls } = fakeStorage();
    expect(await eraseContact(deps, employee, { contactId: a.contact.id, confirm: DELETE_CONFIRMATION_WORD })).toEqual({
      ok: false,
      error: ERASE_MESSAGES.forbidden,
    });
    for (const confirm of ["supprimer", "SUPPRIME", "", null, undefined, 1]) {
      expect(await eraseContact(deps, owner, { contactId: a.contact.id, confirm })).toEqual({
        ok: false,
        error: ERASE_MESSAGES.confirm,
        field: "confirm",
      });
    }
    expect(calls).toEqual([]);
    expect(await rows(contacts)).toBe(1);
  });

  it("retire les photos AVANT d'effacer la base", async () => {
    const a = await seedPerson("Alice");
    const { deps, calls, reports, watch } = fakeStorage();
    watch(a.contact.id);
    const result = await eraseContact(deps, owner, { contactId: a.contact.id, confirm: ` ${DELETE_CONFIRMATION_WORD} ` });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warning).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0].contactStillThere).toBe(true);
    expect(calls[0].paths.sort()).toEqual(["jobs/Alice/avant.jpg", "site/Alice/a.jpg", "site/Alice/b.png"]);
    expect(await rows(contacts)).toBe(0);
    // Le PDF du devis (phase 2) est signalé, sans donnée personnelle.
    expect(reports).toEqual([{ source: "rgpd.suppression.devis", contactId: a.contact.id, documentPaths: ["devis/Alice.pdf"] }]);
  });

  it("échec du stockage : rien n'est effacé, on peut réessayer", async () => {
    const a = await seedPerson("Alice");
    const { deps, reports } = fakeStorage({ fail: true });
    expect(await eraseContact(deps, owner, { contactId: a.contact.id, confirm: DELETE_CONFIRMATION_WORD })).toEqual({
      ok: false,
      error: ERASE_MESSAGES.storage,
    });
    expect(await rows(contacts)).toBe(1);
    expect(await rows(leads)).toBe(2);
    expect(reports).toEqual([{ source: "rgpd.suppression.photos", contactId: a.contact.id }]);
  });

  it("stockage non configuré : base effacée, chemins signalés pour un nettoyage manuel", async () => {
    const a = await seedPerson("Alice");
    const { deps, calls, reports } = fakeStorage({ configured: false });
    const result = await eraseContact(deps, owner, { contactId: a.contact.id, confirm: DELETE_CONFIRMATION_WORD });
    expect(result).toMatchObject({ ok: true, warning: ERASE_MESSAGES.storageMissing });
    expect(calls).toEqual([]);
    expect(await rows(contacts)).toBe(0);
    expect(reports[0]).toMatchObject({ source: "rgpd.suppression.photos", contactId: a.contact.id });
    expect((reports[0].photoPaths as string[]).sort()).toEqual(["jobs/Alice/avant.jpg", "site/Alice/a.jpg", "site/Alice/b.png"]);
  });

  it("contact sans photo ni devis : aucun appel au stockage, aucun signalement", async () => {
    const plain = await insertContact(t.db, { firstName: "Simple" });
    await insertLead(t.db, { contactId: plain.id });
    const { deps, calls, reports } = fakeStorage();
    expect(await eraseContact(deps, owner, { contactId: plain.id, confirm: DELETE_CONFIRMATION_WORD })).toMatchObject({ ok: true, warning: null });
    expect(calls).toEqual([]);
    expect(reports).toEqual([]);
  });

  it("contact déjà effacé", async () => {
    const { deps } = fakeStorage();
    expect(await eraseContact(deps, owner, { contactId: randomUUID(), confirm: DELETE_CONFIRMATION_WORD })).toEqual({
      ok: false,
      error: ERASE_MESSAGES.notFound,
    });
  });
});
