import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { contacts, leadEvents, leads } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import {
  CrmValidationError,
  LEAD_EVENT_LABELS,
  LeadNotFoundError,
  updateLeadDetails,
  updateLeadLocation,
  type LeadLocation,
} from "@/lib/crm";
import { insertContact, insertLead } from "./test-fixtures";

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
});

afterAll(async () => {
  await t.close();
});

const MELUN: LeadLocation = {
  addressLabel: "2 Rue Paul Doumer 77000 Melun",
  postcode: "77000",
  city: "Melun",
  citycode: "77288",
  lat: 48.539221,
  lng: 2.661763,
  distanceKm: 0.4567,
};

const CESSON: LeadLocation = {
  addressLabel: "12 Rue de la Gare 77240 Cesson",
  postcode: "77240",
  city: "Cesson",
  citycode: "77067",
  lat: 48.562965,
  lng: 2.597355,
  distanceKm: 4.9,
};

async function leadRow(id: string) {
  const [row] = await t.db.select().from(leads).where(eq(leads.id, id));
  return row;
}

async function contactRow(id: string) {
  const [row] = await t.db.select().from(contacts).where(eq(contacts.id, id));
  return row;
}

async function eventsOf(leadId: string) {
  return t.db.select().from(leadEvents).where(eq(leadEvents.leadId, leadId));
}

describe("updateLeadLocation", () => {
  it("enregistre le lieu géocodé sur la demande (distance arrondie au centième)", async () => {
    const lead = await insertLead(t.db, { addressRaw: "2 rue paul doumer", postcode: "77000", city: "melun" });
    await updateLeadLocation(t.db, lead.id, MELUN);
    expect(await leadRow(lead.id)).toMatchObject({
      addressRaw: "2 rue paul doumer",
      addressLabel: "2 Rue Paul Doumer 77000 Melun",
      postcode: "77000",
      city: "Melun",
      citycode: "77288",
      lat: 48.539221,
      lng: 2.661763,
      distanceKm: 0.46,
    });
  });

  it("recopie le lieu sur la fiche contact (dernière adresse connue), adresse saisie comprise", async () => {
    const contact = await insertContact(t.db, { addressRaw: "ancienne adresse", postcode: "91000", city: "Évry" });
    const lead = await insertLead(t.db, { contactId: contact.id, addressRaw: "12 rue de la Gare", postcode: "77240" });
    await updateLeadLocation(t.db, lead.id, CESSON);
    expect(await contactRow(contact.id)).toMatchObject({
      addressRaw: "12 rue de la Gare",
      addressLabel: "12 Rue de la Gare 77240 Cesson",
      postcode: "77240",
      city: "Cesson",
      citycode: "77067",
      lat: 48.562965,
      lng: 2.597355,
      distanceKm: 4.9,
    });
  });

  it("demande sans adresse saisie : l'adresse saisie du contact n'est pas effacée", async () => {
    const contact = await insertContact(t.db, { addressRaw: "5 place Saint-Jean" });
    const lead = await insertLead(t.db, { contactId: contact.id, postcode: "77000", city: "Melun" });
    await updateLeadLocation(t.db, lead.id, { ...MELUN, addressLabel: "Melun" });
    expect(await contactRow(contact.id)).toMatchObject({ addressRaw: "5 place Saint-Jean", addressLabel: "Melun" });
  });

  it("événement « geocode » : distance et code INSEE seulement, jamais l'adresse ni les coordonnées", async () => {
    const lead = await insertLead(t.db, { addressRaw: "2 rue Paul Doumer" });
    await updateLeadLocation(t.db, lead.id, MELUN, { actorType: "agent", actorId: "collecte" });
    const events = await eventsOf(lead.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "geocode", actorType: "agent", actorId: "collecte" });
    expect(events[0].data).toEqual({ distanceKm: 0.46, citycode: "77288" });
    const serialized = JSON.stringify(events[0].data);
    expect(serialized).not.toContain("Doumer");
    expect(serialized).not.toContain("48.5");
    expect(LEAD_EVENT_LABELS[events[0].type]).toBe("Adresse localisée");
  });

  it("auteur par défaut : le système", async () => {
    const lead = await insertLead(t.db);
    await updateLeadLocation(t.db, lead.id, MELUN);
    const [event] = await eventsOf(lead.id);
    expect(event).toMatchObject({ type: "geocode", actorType: "systeme", actorId: null });
  });

  it("ne remplace pas le code postal ou la ville saisis par du vide", async () => {
    const lead = await insertLead(t.db, { postcode: "77240", city: "Cesson" });
    await updateLeadLocation(t.db, lead.id, { ...CESSON, addressLabel: null, postcode: null, city: null, citycode: null });
    expect(await leadRow(lead.id)).toMatchObject({
      postcode: "77240",
      city: "Cesson",
      addressLabel: null,
      citycode: null,
      lat: 48.562965,
      distanceKm: 4.9,
    });
    const [event] = await eventsOf(lead.id);
    expect(event.data).toEqual({ distanceKm: 4.9, citycode: null });
  });

  it("rejouée avec le même résultat : aucune écriture ni second événement (idempotent)", async () => {
    const lead = await insertLead(t.db);
    await updateLeadLocation(t.db, lead.id, MELUN);
    const before = await leadRow(lead.id);
    await updateLeadLocation(t.db, lead.id, MELUN);
    await updateLeadLocation(t.db, lead.id, { ...MELUN, distanceKm: 0.46 });
    const after = await leadRow(lead.id);
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
    expect(await eventsOf(lead.id)).toHaveLength(1);
  });

  it("nouveau géocodage (adresse corrigée) : le lieu est remplacé et un nouvel événement est écrit", async () => {
    const lead = await insertLead(t.db, { addressRaw: "2 rue Paul Doumer", postcode: "77000", city: "Melun" });
    await updateLeadLocation(t.db, lead.id, MELUN);
    await updateLeadLocation(t.db, lead.id, CESSON);
    expect(await leadRow(lead.id)).toMatchObject({ city: "Cesson", citycode: "77067", distanceKm: 4.9 });
    expect((await eventsOf(lead.id)).map((e) => e.type)).toEqual(["geocode", "geocode"]);
  });

  it("deux demandes du même contact : chaque demande garde son lieu, le contact suit la dernière localisée", async () => {
    const contact = await insertContact(t.db, { companyName: "Syndic Test", type: "pro" });
    const a = await insertLead(t.db, { contactId: contact.id, addressRaw: "2 rue Paul Doumer" });
    const b = await insertLead(t.db, { contactId: contact.id, addressRaw: "12 rue de la Gare" });
    await updateLeadLocation(t.db, a.id, MELUN);
    await updateLeadLocation(t.db, b.id, CESSON);
    expect(await leadRow(a.id)).toMatchObject({ citycode: "77288", distanceKm: 0.46 });
    expect(await leadRow(b.id)).toMatchObject({ citycode: "77067", distanceKm: 4.9 });
    expect(await contactRow(contact.id)).toMatchObject({ addressRaw: "12 rue de la Gare", citycode: "77067", distanceKm: 4.9 });
  });

  it("demande inconnue, identifiant mal formé, coordonnées ou auteur invalides → erreur, rien n'est écrit", async () => {
    await expect(updateLeadLocation(t.db, "00000000-0000-4000-8000-000000000000", MELUN)).rejects.toBeInstanceOf(
      LeadNotFoundError,
    );
    await expect(updateLeadLocation(t.db, "pas-un-uuid", MELUN)).rejects.toBeInstanceOf(LeadNotFoundError);
    const lead = await insertLead(t.db);
    await expect(updateLeadLocation(t.db, lead.id, { ...MELUN, lat: 120 })).rejects.toBeInstanceOf(CrmValidationError);
    await expect(updateLeadLocation(t.db, lead.id, { ...MELUN, distanceKm: -1 })).rejects.toBeInstanceOf(
      CrmValidationError,
    );
    await expect(
      updateLeadLocation(t.db, lead.id, MELUN, { actorType: "robot" as never }),
    ).rejects.toBeInstanceOf(CrmValidationError);
    expect(await leadRow(lead.id)).toMatchObject({ lat: null, distanceKm: null });
    expect(await eventsOf(lead.id)).toHaveLength(0);
  });

  it("dans une transaction englobante : annulé avec elle (demande, contact et événement)", async () => {
    const contact = await insertContact(t.db);
    const lead = await insertLead(t.db, { contactId: contact.id });
    await expect(
      t.db.transaction(async (tx) => {
        await updateLeadLocation(tx, lead.id, MELUN);
        throw new Error("échec plus loin dans l'étape");
      }),
    ).rejects.toThrow("échec plus loin");
    expect(await leadRow(lead.id)).toMatchObject({ lat: null, citycode: null });
    expect(await contactRow(contact.id)).toMatchObject({ lat: null, citycode: null });
    expect(await eventsOf(lead.id)).toHaveLength(0);
  });
});

describe("updateLeadDetails — lieu d'intervention saisi", () => {
  const human = { actorType: "humain" as const, actorId: "00000000-0000-4000-8000-000000000001" };

  it("adresse, code postal et ville saisis sont nettoyés et enregistrés sur la demande", async () => {
    const lead = await insertLead(t.db);
    const updated = await updateLeadDetails(
      t.db,
      lead.id,
      { addressRaw: "  8  avenue de   Fontainebleau ", postcode: "77 310", city: " Pringy " },
      human,
    );
    expect(updated).toMatchObject({ addressRaw: "8 avenue de Fontainebleau", postcode: "77310", city: "Pringy" });
    const [event] = await eventsOf(lead.id);
    expect(event.type).toBe("fiche_modifiee");
    // Rien n'était géocodé : pas de réinitialisation signalée ; les valeurs ne sont jamais dans l'historique.
    expect(event.data).toEqual({ changedKeys: ["addressRaw", "postcode", "city"] });
  });

  for (const [label, patch] of [
    ["l'adresse", { addressRaw: "12 rue de la Gare" }],
    ["le code postal", { postcode: "77240" }],
    ["la ville", { city: "Cesson" }],
    ["l'adresse (effacée)", { addressRaw: null }],
  ] as const) {
    it(`changer ${label} remet à vide le géocodage précédent (à géocoder de nouveau)`, async () => {
      const lead = await insertLead(t.db, { addressRaw: "2 rue Paul Doumer", postcode: "77000", city: "Melun" });
      await updateLeadLocation(t.db, lead.id, MELUN);
      const updated = await updateLeadDetails(t.db, lead.id, patch, human);
      expect(updated).toMatchObject({ addressLabel: null, citycode: null, lat: null, lng: null, distanceKm: null });
      const events = await eventsOf(lead.id);
      const edit = events.find((e) => e.type === "fiche_modifiee");
      expect(edit?.data).toEqual({ changedKeys: Object.keys(patch), geocodageReinitialise: true });
    });
  }

  it("lieu saisi inchangé (aux espaces près) : le géocodage est conservé", async () => {
    const lead = await insertLead(t.db, { addressRaw: "2 rue Paul Doumer", postcode: "77000", city: "Melun" });
    await updateLeadLocation(t.db, lead.id, MELUN);
    const updated = await updateLeadDetails(
      t.db,
      lead.id,
      { addressRaw: " 2 rue  Paul Doumer ", postcode: "77 000", city: "Melun", floor: 3 },
      human,
    );
    expect(updated).toMatchObject({ floor: 3, citycode: "77288", lat: 48.539221, distanceKm: 0.46 });
    const edit = (await eventsOf(lead.id)).find((e) => e.type === "fiche_modifiee");
    expect(edit?.data).toEqual({ changedKeys: ["floor"] });
  });

  it("modifier un autre champ de la fiche ne touche pas au géocodage", async () => {
    const lead = await insertLead(t.db, { postcode: "77000", city: "Melun" });
    await updateLeadLocation(t.db, lead.id, MELUN);
    const updated = await updateLeadDetails(t.db, lead.id, { surfaceM2: 60 }, human);
    expect(updated).toMatchObject({ surfaceM2: 60, citycode: "77288", distanceKm: 0.46 });
  });

  it("le lieu du contact n'est pas modifié par une correction de la demande", async () => {
    const contact = await insertContact(t.db);
    const lead = await insertLead(t.db, { contactId: contact.id, postcode: "77000", city: "Melun" });
    await updateLeadLocation(t.db, lead.id, MELUN);
    await updateLeadDetails(t.db, lead.id, { city: "Cesson", postcode: "77240" }, human);
    // Le contact garde la dernière adresse LOCALISÉE, jusqu'au prochain géocodage.
    expect(await contactRow(contact.id)).toMatchObject({ city: "Melun", citycode: "77288", distanceKm: 0.46 });
  });

  it("les champs issus du géocodage ne se modifient pas par la fiche ; texte trop long refusé", async () => {
    const lead = await insertLead(t.db);
    for (const patch of [{ lat: 48.5 }, { distanceKm: 1 }, { citycode: "77288" }, { addressLabel: "x" }]) {
      await expect(updateLeadDetails(t.db, lead.id, patch as never, human)).rejects.toBeInstanceOf(CrmValidationError);
    }
    await expect(updateLeadDetails(t.db, lead.id, { addressRaw: "x".repeat(501) }, human)).rejects.toBeInstanceOf(
      CrmValidationError,
    );
    expect(await eventsOf(lead.id)).toHaveLength(0);
  });
});
