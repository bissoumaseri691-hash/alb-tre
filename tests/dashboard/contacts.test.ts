/**
 * Liste des contacts (étape 6g) et encart « Autres demandes de ce contact ».
 * Cloisonnement de l'employé (ni contact, ni nombre, ni dernière demande qui ne lui soit
 * assignée), recherche (nom, société, ville, code postal, email, téléphone), tri, troncature.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { contacts, leads, users, type NewContact, type NewLead } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import type { CurrentUser } from "@/lib/auth/types";
import { CONTACTS_LIMIT, listContactLeads, listContacts } from "@/lib/crm";
import { loadContacts, loadOtherLeads, parseContactsSearch } from "@/lib/dashboard/contacts";
import { loadLeadView } from "@/lib/dashboard/lead";

let t: TestDb;
const owner: Pick<CurrentUser, "id" | "role"> = { id: randomUUID(), role: "proprietaire" };
const employee: Pick<CurrentUser, "id" | "role"> = { id: randomUUID(), role: "employe" };
const NOW = new Date("2026-12-05T10:00:00.000Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

async function contact(values: Partial<NewContact> = {}): Promise<string> {
  const [row] = await t.db
    .insert(contacts)
    .values({ type: "particulier", ...values })
    .returning({ id: contacts.id });
  return row.id;
}

async function lead(contactId: string, values: Partial<NewLead> = {}): Promise<string> {
  const [row] = await t.db
    .insert(leads)
    .values({ contactId, source: "site", sourceRef: `test-${randomUUID()}`, receivedAt: hoursAgo(1), ...values })
    .returning({ id: leads.id });
  return row.id;
}

beforeAll(async () => {
  t = await createTestDb();
  await t.db.insert(users).values([
    { id: owner.id, email: "patron@exemple.fr", fullName: "Patron", role: "proprietaire" },
    { id: employee.id, email: "employe@exemple.fr", fullName: "Alex", role: "employe" },
  ]);
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  await t.db.delete(leads);
  await t.db.delete(contacts);
});

/** Trois contacts : Léa (2 demandes, une seule assignée à l'employé), un syndic, Marc (sans demande). */
async function seedThree() {
  const lea = await contact({
    firstName: "Léa",
    lastName: "Martin",
    email: "lea.martin@example.fr",
    emailNormalized: "lea.martin@example.fr",
    phone: "06 12 34 56 78",
    phoneE164: "+33612345678",
    postcode: "77000",
    city: "Melun",
    consentAt: hoursAgo(50),
    consentText: "J'accepte…",
    consentChannel: "site_form",
  });
  const leaOld = await lead(lea, { receivedAt: hoursAgo(48), status: "perdu", service: "canape", assignedTo: employee.id, city: "Melun" });
  const leaNew = await lead(lea, { receivedAt: hoursAgo(2), status: "qualifie", service: "matelas" });

  const syndic = await contact({
    type: "pro",
    firstName: "Nadia",
    lastName: "Robert",
    companyName: "Syndic Les Tilleuls",
    email: "syndic@example.fr",
    emailNormalized: "syndic@example.fr",
    phoneE164: "+33199001004",
    postcode: "77240",
    city: "Cesson",
    oppositionAt: hoursAgo(5),
  });
  const syndicLead = await lead(syndic, { receivedAt: hoursAgo(10), status: "devis_a_valider", service: "parties_communes", assignedTo: employee.id });

  const marc = await contact({ firstName: "Marc", lastName: "Durand", postcode: "75011", city: "Paris" });
  return { lea, leaOld, leaNew, syndic, syndicLead, marc };
}

describe("liste des contacts : propriétaire", () => {
  it("tous les contacts, du plus récemment actif au plus ancien ; contact sans demande en dernier", async () => {
    const s = await seedThree();
    const data = await loadContacts(t.db, owner, {}, NOW);
    expect(data.seesAll).toBe(true);
    expect(data.truncated).toBe(false);
    expect(data.rows.map((r) => r.id)).toEqual([s.lea, s.syndic, s.marc]);

    const [lea, syndic, marc] = data.rows;
    expect(lea).toMatchObject({
      name: "Léa Martin",
      company: null,
      typeLabel: "Particulier",
      email: "lea.martin@example.fr",
      phone: "06 12 34 56 78",
      place: "77000 Melun",
      leadCount: 2,
      openLeadCount: 1,
      opposition: false,
      consent: true,
    });
    expect(lea.lastLead).toMatchObject({ id: s.leaNew, status: "qualifie", service: "Nettoyage de matelas", source: "Site web" });

    expect(syndic).toMatchObject({ name: "Nadia Robert", company: "Syndic Les Tilleuls", leadCount: 1, openLeadCount: 1, opposition: true, consent: false });
    expect(marc).toMatchObject({ name: "Marc Durand", leadCount: 0, openLeadCount: 0, lastLead: null, phone: "—" });
  });

  it("société seule : le nom affiché est la société, sans répétition", async () => {
    const id = await contact({ type: "pro", companyName: "Cabinet Girard" });
    await lead(id);
    const [row] = (await loadContacts(t.db, owner, {}, NOW)).rows;
    expect(row).toMatchObject({ name: "Cabinet Girard", company: null, typeLabel: "Professionnel" });
  });
});

describe("liste des contacts : employé", () => {
  it("seulement les contacts de ses demandes, et seulement ses demandes comptées", async () => {
    const s = await seedThree();
    const data = await loadContacts(t.db, employee, {}, NOW);
    expect(data.seesAll).toBe(false);
    // Marc (aucune demande) n'apparaît pas ; Léa est classée sur SA demande à lui (48 h), après le syndic (10 h).
    expect(data.rows.map((r) => r.id)).toEqual([s.syndic, s.lea]);
    const lea = data.rows.find((r) => r.id === s.lea);
    expect(lea).toMatchObject({ leadCount: 1, openLeadCount: 0 });
    // La demande la plus récente de Léa ne lui est pas assignée : jamais renvoyée.
    expect(lea?.lastLead?.id).toBe(s.leaOld);
  });

  it("un contact dont aucune demande ne lui est assignée n'apparaît pas, même cherché par son nom", async () => {
    await seedThree();
    const other = await contact({ firstName: "Zoé", lastName: "Secret" });
    await lead(other, { assignedTo: owner.id });
    expect((await loadContacts(t.db, employee, { q: "Secret" }, NOW)).rows).toEqual([]);
    expect((await loadContacts(t.db, owner, { q: "Secret" }, NOW)).rows.map((r) => r.id)).toEqual([other]);
  });
});

describe("recherche", () => {
  it.each([
    ["nom", "martin", "lea"],
    ["prénom et nom", "Léa Martin", "lea"],
    ["nom et prénom", "Martin Léa", "lea"],
    ["société", "tilleuls", "syndic"],
    ["ville", "cesson", "syndic"],
    ["code postal", "770", "lea"],
    ["email (fragment)", "LEA.MARTIN@", "lea"],
    ["téléphone national", "06 12 34 56 78", "lea"],
    ["téléphone international", "+33 6 12 34", "lea"],
    ["fragment de téléphone", "0612", "lea"],
    ["fixe", "01 99 00 10 04", "syndic"],
  ] as const)("%s : « %s »", async (_label, q, expected) => {
    const s = await seedThree();
    const ids = (await loadContacts(t.db, owner, parseContactsSearch({ q }), NOW)).rows.map((r) => r.id);
    expect(ids).toEqual([s[expected]]);
  });

  it("les jokers de LIKE sont pris littéralement ; type filtré", async () => {
    const s = await seedThree();
    expect((await loadContacts(t.db, owner, { q: "%" }, NOW)).rows).toEqual([]);
    expect((await loadContacts(t.db, owner, { q: "_" }, NOW)).rows).toEqual([]);
    expect((await loadContacts(t.db, owner, { type: "pro" }, NOW)).rows.map((r) => r.id)).toEqual([s.syndic]);
    expect((await loadContacts(t.db, owner, { type: "particulier", q: "Cesson" }, NOW)).rows).toEqual([]);
  });

  it("paramètres d'URL : valeur invalide ignorée, espaces retirés, première valeur d'une liste", () => {
    expect(parseContactsSearch({})).toEqual({});
    expect(parseContactsSearch({ q: "  ", type: "inconnu" })).toEqual({});
    expect(parseContactsSearch({ q: " Léa ", type: "pro" })).toEqual({ q: "Léa", type: "pro" });
    expect(parseContactsSearch({ q: ["a", "b"], type: ["particulier"] })).toEqual({ q: "a", type: "particulier" });
    expect(parseContactsSearch({ q: "x".repeat(101) })).toEqual({});
  });
});

describe("troncature", () => {
  it(`au plus ${CONTACTS_LIMIT} contacts, et l'écran le sait`, async () => {
    await t.db.insert(contacts).values(Array.from({ length: CONTACTS_LIMIT + 1 }, (_, i) => ({ firstName: `P${i}` })));
    const full = await listContacts(t.db);
    expect(full.items).toHaveLength(CONTACTS_LIMIT);
    expect(full.truncated).toBe(true);
    await t.db.delete(contacts).where(eq(contacts.firstName, "P0"));
    const exact = await listContacts(t.db);
    expect(exact.items).toHaveLength(CONTACTS_LIMIT);
    expect(exact.truncated).toBe(false);
  });
});

describe("autres demandes du contact (fiche lead)", () => {
  it("propriétaire : toutes les autres demandes, la fiche affichée exclue, plus récente d'abord", async () => {
    const s = await seedThree();
    const third = await lead(s.lea, { receivedAt: hoursAgo(1), service: "tapis", city: "Dammarie-les-Lys" });
    const others = await loadOtherLeads(t.db, owner, { id: s.leaNew, contactId: s.lea });
    expect(others.map((o) => o.id)).toEqual([third, s.leaOld]);
    expect(others[0]).toMatchObject({ service: "Nettoyage de tapis", city: "Dammarie-les-Lys", source: "Site web", status: "nouveau" });
    expect(others[1].city).toBe("Melun");
  });

  it("employé : seulement ses demandes ; fiche lead sans fuite", async () => {
    const s = await seedThree();
    const mine = await lead(s.lea, { receivedAt: hoursAgo(30), assignedTo: employee.id });
    expect((await loadOtherLeads(t.db, employee, { id: s.leaOld, contactId: s.lea })).map((o) => o.id)).toEqual([mine]);

    const view = await loadLeadView(t.db, employee, s.leaOld);
    expect(view?.otherLeads.map((o) => o.id)).toEqual([mine]);
    const ownerView = await loadLeadView(t.db, owner, s.leaOld);
    expect(ownerView?.otherLeads.map((o) => o.id)).toEqual([s.leaNew, mine]);
    // La demande non assignée reste inaccessible à l'employé.
    expect(await loadLeadView(t.db, employee, s.leaNew)).toBeNull();
  });

  it("une seule demande : rien à afficher ; identifiant de contact invalide refusé", async () => {
    const s = await seedThree();
    expect(await loadOtherLeads(t.db, owner, { id: s.syndicLead, contactId: s.syndic })).toEqual([]);
    await expect(listContactLeads(t.db, "pas-un-uuid")).rejects.toThrow();
  });
});
