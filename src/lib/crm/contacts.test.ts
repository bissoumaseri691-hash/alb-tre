import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { contacts } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import type { Db } from "@/db/types";
import {
  ContactNotFoundError,
  CrmValidationError,
  findOrCreateContact,
  splitFullName,
  updateContactLocation,
  type ContactInput,
} from "@/lib/crm";
import { isUniqueViolation } from "./utils";

let t: TestDb;
let n = 0;

beforeAll(async () => {
  t = await createTestDb();
});

afterAll(async () => {
  await t.close();
});

/** Email et téléphone uniques par test (les tests partagent la même base). */
function unique() {
  n += 1;
  const suffix = String(n).padStart(2, "0");
  return { email: `client${n}@exemple.fr`, phone: `06 11 22 33 ${suffix}`, e164: `+336112233${suffix}` };
}

const consent = (at = new Date("2026-11-01T09:00:00Z")): ContactInput["consent"] => ({
  text: "J'accepte d'être recontacté par Nettoyage Test au sujet de ma demande",
  channel: "meta_form",
  at,
});

/**
 * Simule une arrivée simultanée qui aurait échappé aux verrous consultatifs : les `misses`
 * premières recherches ne « voient » pas la fiche (créée entre-temps par une autre transaction),
 * l'écriture bute donc sur l'index unique de l'email. Tout le reste va à la vraie base.
 */
function withBlindLookups(db: Db, misses: number): { db: Db; lookups: () => number } {
  let lookups = 0;
  type Chain = (...args: unknown[]) => unknown;
  // Requête factice : chaque méthode (from, where, orderBy, limit…) se renvoie elle-même, et
  // son attente donne une liste vide.
  const noRows: Chain = new Proxy((() => undefined) as Chain, {
    get: (_target, prop) => (prop === "then" ? (resolve: (rows: unknown[]) => unknown) => resolve([]) : () => noRows),
  });
  const wrap = <T extends object>(target: T): T =>
    new Proxy(target, {
      get(obj, prop) {
        const real = obj as unknown as {
          select: Chain;
          transaction: (fn: (tx: object) => Promise<unknown>) => Promise<unknown>;
        };
        if (prop === "select") {
          return (...args: unknown[]) => {
            lookups += 1;
            return lookups <= misses ? noRows : real.select(...args);
          };
        }
        if (prop === "transaction") {
          return (fn: (tx: object) => Promise<unknown>) => real.transaction((tx) => fn(wrap(tx)));
        }
        const value: unknown = Reflect.get(obj, prop, obj);
        return typeof value === "function" ? (value as Chain).bind(obj) : value;
      },
    });
  return { db: wrap(db), lookups: () => lookups };
}

describe("splitFullName", () => {
  it("premier mot = prénom, reste = nom", () => {
    expect(splitFullName("Jean Dupont")).toEqual({ firstName: "Jean", lastName: "Dupont" });
    expect(splitFullName("  Marie   Claire  de La Tour ")).toEqual({ firstName: "Marie", lastName: "Claire de La Tour" });
    expect(splitFullName("Madonna")).toEqual({ firstName: "Madonna", lastName: null });
    expect(splitFullName("  ")).toEqual({ firstName: null, lastName: null });
    expect(splitFullName(null)).toEqual({ firstName: null, lastName: null });
  });
});

describe("findOrCreateContact", () => {
  it("crée un contact normalisé (email, E.164, nom complet séparé, consentement)", async () => {
    const u = unique();
    const r = await findOrCreateContact(t.db, {
      fullName: "Camille Martin",
      email: `  ${u.email.toUpperCase()} `,
      phone: u.phone,
      postcode: "77 000",
      city: " Melun ",
      consent: consent(),
    });
    expect(r.created).toBe(true);
    expect(r.matchedBy).toBeNull();
    expect(r.contact).toMatchObject({
      type: "particulier",
      firstName: "Camille",
      lastName: "Martin",
      emailNormalized: u.email,
      phone: u.phone,
      phoneE164: u.e164,
      postcode: "77000",
      city: "Melun",
      consentChannel: "meta_form",
      consentText: "J'accepte d'être recontacté par Nettoyage Test au sujet de ma demande",
    });
    expect(r.contact.consentAt?.toISOString()).toBe("2026-11-01T09:00:00.000Z");
  });

  it("dédoublonne par email (casse et espaces différents)", async () => {
    const u = unique();
    const first = await findOrCreateContact(t.db, { firstName: "Paul", email: u.email, consent: null });
    const again = await findOrCreateContact(t.db, { firstName: "Paul", email: ` ${u.email.toUpperCase()}`, consent: null });
    expect(again).toMatchObject({ created: false, matchedBy: "email" });
    expect(again.contact.id).toBe(first.contact.id);
  });

  it("dédoublonne par téléphone, quel que soit le format", async () => {
    const u = unique();
    const first = await findOrCreateContact(t.db, { firstName: "Léa", phone: u.phone, consent: null });
    for (const format of [u.e164, u.e164.replace("+33", "0033"), u.phone.replace(/ /g, "."), `+33 ${u.phone.slice(1)}`]) {
      const again = await findOrCreateContact(t.db, { phone: format, consent: null });
      expect(again, format).toMatchObject({ created: false, matchedBy: "phone" });
      expect(again.contact.id).toBe(first.contact.id);
    }
  });

  it("l'email est prioritaire sur le téléphone", async () => {
    const a = unique();
    const b = unique();
    const byEmail = await findOrCreateContact(t.db, { firstName: "A", email: a.email, consent: null });
    await findOrCreateContact(t.db, { firstName: "B", phone: b.phone, consent: null });
    const r = await findOrCreateContact(t.db, { email: a.email, phone: b.phone, consent: null });
    expect(r.matchedBy).toBe("email");
    expect(r.contact.id).toBe(byEmail.contact.id);
  });

  it("sur correspondance : complète les champs vides, n'écrase jamais (ni par du vide, ni par une autre valeur)", async () => {
    const u = unique();
    const first = await findOrCreateContact(t.db, {
      firstName: "Jean",
      lastName: "Dupont",
      email: u.email,
      city: "Melun",
      consent: null,
    });
    const again = await findOrCreateContact(t.db, {
      firstName: null,
      lastName: "",
      fullName: "Jeanne Durand",
      email: u.email,
      phone: u.phone,
      city: "   ",
      postcode: "77000",
      address: "2 rue Paul Doumer",
      companyName: null,
      consent: null,
    });
    expect(again.created).toBe(false);
    expect(again.contact).toMatchObject({
      id: first.contact.id,
      firstName: "Jean",
      lastName: "Dupont",
      city: "Melun",
      // Champs vides en base : complétés.
      phoneE164: u.e164,
      phone: u.phone,
      postcode: "77000",
      addressRaw: "2 rue Paul Doumer",
    });
  });

  it("ne remplace pas un téléphone ou un email déjà connus", async () => {
    const u = unique();
    const other = unique();
    await findOrCreateContact(t.db, { email: u.email, phone: u.phone, consent: null });
    const r = await findOrCreateContact(t.db, { email: u.email, phone: other.phone, consent: null });
    expect(r.contact.phoneE164).toBe(u.e164);
  });

  it("consentement : enregistré s'il n'y en a pas, jamais remplacé ensuite", async () => {
    const u = unique();
    await findOrCreateContact(t.db, { email: u.email, consent: null });
    const withConsent = await findOrCreateContact(t.db, { email: u.email, consent: consent(new Date("2026-11-02T08:00:00Z")) });
    expect(withConsent.contact.consentAt?.toISOString()).toBe("2026-11-02T08:00:00.000Z");
    const later = await findOrCreateContact(t.db, {
      email: u.email,
      consent: { text: "Autre texte", channel: "site_form", at: new Date("2026-11-05T08:00:00Z") },
    });
    expect(later.contact.consentAt?.toISOString()).toBe("2026-11-02T08:00:00.000Z");
    expect(later.contact.consentChannel).toBe("meta_form");
  });

  it("type : fourni par l'entrée ; déduit « pro » si raison sociale ; requalifié pro, jamais rétrogradé", async () => {
    const a = unique();
    const pro = await findOrCreateContact(t.db, { companyName: "SCI Les Tilleuls", email: a.email, consent: null });
    expect(pro.contact.type).toBe("pro");
    const stillPro = await findOrCreateContact(t.db, { type: "particulier", email: a.email, consent: null });
    expect(stillPro.contact.type).toBe("pro");

    const b = unique();
    await findOrCreateContact(t.db, { type: "particulier", email: b.email, consent: null });
    const upgraded = await findOrCreateContact(t.db, { type: "pro", email: b.email, consent: null });
    expect(upgraded.contact.type).toBe("pro");
  });

  it("prénom seul + nom complet → nom déduit", async () => {
    const u = unique();
    const r = await findOrCreateContact(t.db, { firstName: "Jean", fullName: "Jean de La Fontaine", email: u.email, consent: null });
    expect(r.contact).toMatchObject({ firstName: "Jean", lastName: "de La Fontaine" });
  });

  it("email invalide non conservé ; téléphone invalide conservé tel quel (lisible) mais sans E.164", async () => {
    const r = await findOrCreateContact(t.db, { firstName: "X", email: "pas-un-email", phone: "12", consent: null });
    expect(r.created).toBe(true);
    expect(r.contact).toMatchObject({ email: null, emailNormalized: null, phone: "12", phoneE164: null });
  });

  it("sans email ni téléphone : toujours une nouvelle fiche", async () => {
    const a = await findOrCreateContact(t.db, { firstName: "Anonyme", consent: null });
    const b = await findOrCreateContact(t.db, { firstName: "Anonyme", consent: null });
    expect(a.contact.id).not.toBe(b.contact.id);
  });

  it("SIRET : 14 chiffres conservés, sinon ignoré", async () => {
    const a = await findOrCreateContact(t.db, { companyName: "Bat'Pro", siret: "123 456 789 00012", consent: null });
    expect(a.contact.siret).toBe("12345678900012");
    const b = await findOrCreateContact(t.db, { companyName: "Bat'Pro", siret: "1234", consent: null });
    expect(b.contact.siret).toBeNull();
  });

  it("entrée invalide → CrmValidationError", async () => {
    await expect(
      findOrCreateContact(t.db, {
        email: "a@b.fr",
        consent: { text: "ok", channel: "telephone" as never, at: new Date() },
      }),
    ).rejects.toBeInstanceOf(CrmValidationError);
    await expect(
      findOrCreateContact(t.db, { email: "a@b.fr", consent: { text: "ok", channel: "site_form", at: new Date("x") } }),
    ).rejects.toBeInstanceOf(CrmValidationError);
  });

  it("deux arrivées simultanées du même client → une seule fiche", async () => {
    const u = unique();
    const results = await Promise.all([
      findOrCreateContact(t.db, { email: u.email, consent: null }),
      findOrCreateContact(t.db, { email: u.email, consent: null }),
      findOrCreateContact(t.db, { phone: u.phone, email: u.email, consent: null }),
    ]);
    expect(new Set(results.map((r) => r.contact.id)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    const rows = await t.db.select().from(contacts).where(eq(contacts.emailNormalized, u.email));
    expect(rows).toHaveLength(1);
  });
});

describe("findOrCreateContact — index unique sur l'email (filet de sécurité)", () => {
  it("la base refuse un second contact avec le même email normalisé", async () => {
    const u = unique();
    await findOrCreateContact(t.db, { firstName: "Unique", email: u.email, consent: null });
    const err = await t.db
      .insert(contacts)
      .values({ firstName: "Doublon", emailNormalized: u.email })
      .then(
        () => null,
        (e: unknown) => e,
      );
    // Erreur du pilote enveloppée par Drizzle : reconnue, avec le nom de l'index.
    expect(isUniqueViolation(err)).toBe(true);
    expect(isUniqueViolation(err, "contacts_email_normalized_uq")).toBe(true);
    expect(isUniqueViolation(err, "leads_source_ref_uq")).toBe(false);
    // Plusieurs fiches SANS email restent possibles (index partiel).
    await t.db.insert(contacts).values([{ firstName: "Sans email 1" }, { firstName: "Sans email 2" }]);
  });

  it("fiche créée entre la lecture et l'écriture : pas d'erreur, la fiche existante est relue et complétée", async () => {
    const u = unique();
    const first = await findOrCreateContact(t.db, { firstName: "Inès", email: u.email, consent: null });

    const blind = withBlindLookups(t.db, 1);
    const again = await findOrCreateContact(blind.db, {
      firstName: "Autre prénom",
      lastName: "Roche",
      email: u.email.toUpperCase(),
      phone: u.phone,
      consent: consent(),
    });
    // Recherche par email aveugle, puis par téléphone (rien) → insertion refusée par l'index
    // unique → relecture par email → fiche trouvée.
    expect(blind.lookups()).toBe(3);
    expect(again).toMatchObject({ created: false, matchedBy: "email" });
    expect(again.contact).toMatchObject({
      id: first.contact.id,
      firstName: "Inès",
      lastName: "Roche",
      phoneE164: u.e164,
      consentChannel: "meta_form",
    });
    expect(await t.db.select().from(contacts).where(eq(contacts.emailNormalized, u.email))).toHaveLength(1);
  });

  it("dans une transaction englobante : la violation est absorbée, la transaction reste utilisable", async () => {
    const u = unique();
    const other = unique();
    const first = await findOrCreateContact(t.db, { firstName: "Hugo", email: u.email, consent: null });

    const blind = withBlindLookups(t.db, 1);
    const result = await blind.db.transaction(async (tx) => {
      const r = await findOrCreateContact(tx, { firstName: "Hugo", email: u.email, consent: null });
      // Une écriture APRÈS la violation absorbée : impossible si la transaction était invalidée.
      await tx.insert(contacts).values({ firstName: "Après", emailNormalized: other.email });
      return r;
    });
    expect(result).toMatchObject({ created: false, matchedBy: "email", contact: { id: first.contact.id } });
    expect(await t.db.select().from(contacts).where(eq(contacts.emailNormalized, other.email))).toHaveLength(1);
  });

  it("email pris par une autre fiche pendant qu'on complète une fiche trouvée par téléphone : l'email l'emporte", async () => {
    const a = unique();
    const b = unique();
    const byPhone = await findOrCreateContact(t.db, { firstName: "Tél", phone: a.phone, consent: null });
    const byEmail = await findOrCreateContact(t.db, { firstName: "Mail", email: b.email, consent: null });

    // Recherche par email aveugle → fiche trouvée par téléphone → ajout de l'email refusé par
    // l'index unique → relecture : la fiche qui porte déjà cet email fait référence.
    const blind = withBlindLookups(t.db, 1);
    const r = await findOrCreateContact(blind.db, { email: b.email, phone: a.phone, consent: null });
    expect(r).toMatchObject({ created: false, matchedBy: "email", contact: { id: byEmail.contact.id } });
    const [untouched] = await t.db.select().from(contacts).where(eq(contacts.id, byPhone.contact.id));
    expect(untouched.emailNormalized).toBeNull();
  });

  it("une seule nouvelle tentative : si la violation persiste, l'erreur remonte sans rien écrire", async () => {
    const u = unique();
    await findOrCreateContact(t.db, { firstName: "Persistant", email: u.email, consent: null });
    const blind = withBlindLookups(t.db, Number.POSITIVE_INFINITY);
    await expect(findOrCreateContact(blind.db, { firstName: "Bis", email: u.email, consent: null })).rejects.toThrow();
    expect(blind.lookups()).toBe(2);
    expect(await t.db.select().from(contacts).where(eq(contacts.emailNormalized, u.email))).toHaveLength(1);
  });
});

describe("updateContactLocation", () => {
  it("enregistre l'adresse BAN, les coordonnées et la distance arrondie", async () => {
    const { contact } = await findOrCreateContact(t.db, { firstName: "Loc", postcode: "77000", city: "Melun", consent: null });
    await updateContactLocation(t.db, contact.id, {
      addressLabel: "2 Rue Paul Doumer 77000 Melun",
      postcode: "77000",
      city: "Melun",
      citycode: "77288",
      lat: 48.539221,
      lng: 2.661763,
      distanceKm: 0.4567,
    });
    const [row] = await t.db.select().from(contacts).where(eq(contacts.id, contact.id));
    expect(row).toMatchObject({
      addressLabel: "2 Rue Paul Doumer 77000 Melun",
      citycode: "77288",
      lat: 48.539221,
      lng: 2.661763,
      distanceKm: 0.46,
    });
  });

  it("ne remplace pas le code postal ou la ville saisis par du vide", async () => {
    const { contact } = await findOrCreateContact(t.db, { firstName: "Loc2", postcode: "77240", city: "Cesson", consent: null });
    await updateContactLocation(t.db, contact.id, {
      addressLabel: null,
      postcode: null,
      city: null,
      citycode: "77067",
      lat: 48.562965,
      lng: 2.597355,
      distanceKm: 4.9,
    });
    const [row] = await t.db.select().from(contacts).where(eq(contacts.id, contact.id));
    expect(row).toMatchObject({ postcode: "77240", city: "Cesson", citycode: "77067" });
  });

  it("contact inconnu ou coordonnées invalides → erreur", async () => {
    const loc = { addressLabel: null, postcode: null, city: null, citycode: null, lat: 48.5, lng: 2.6, distanceKm: 1 };
    await expect(updateContactLocation(t.db, "00000000-0000-4000-8000-000000000000", loc)).rejects.toBeInstanceOf(
      ContactNotFoundError,
    );
    await expect(updateContactLocation(t.db, "pas-un-uuid", loc)).rejects.toBeInstanceOf(ContactNotFoundError);
    const { contact } = await findOrCreateContact(t.db, { firstName: "Loc3", consent: null });
    await expect(updateContactLocation(t.db, contact.id, { ...loc, lat: 120 })).rejects.toBeInstanceOf(CrmValidationError);
  });
});
