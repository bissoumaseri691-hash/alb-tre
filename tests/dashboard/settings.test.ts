/**
 * Écran « Réglages », partie 1 : Société, Zone, Modèles de messages.
 * Droits revérifiés dans la logique, validation, géocodage du dépôt seulement s'il change,
 * approbation des modèles retirée à toute modification du texte.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { serviceAreas, settings, templates, users } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import type { CurrentUser } from "@/lib/auth/types";
import {
  decideTemplate,
  loadCompany,
  loadTemplates,
  loadZone,
  saveCompanySettings,
  saveTemplate,
  saveZoneSettings,
} from "@/lib/dashboard/settings";
import { GeocodingError, createFakeGeocoder, seedDefaultServiceArea, type GeocodeResult } from "@/lib/geo";
import { seedDefaultTemplates } from "@/lib/messaging";
import { seedDefaultSettings } from "@/lib/settings";

let t: TestDb;
const owner: Pick<CurrentUser, "id" | "role"> = { id: randomUUID(), role: "proprietaire" };
const employee: Pick<CurrentUser, "id" | "role"> = { id: randomUUID(), role: "employe" };
const NOW = new Date("2026-12-05T10:00:00.000Z");

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const COMPANY = {
  nom: "Nettoyage Test",
  raisonSociale: "Nettoyage Test SARL",
  siret: "732 829 320 00074",
  adresse: "1 rue de la Gare, 77000 Melun",
  adressePublique: "77000 Melun",
  telephone: "01 99 00 00 00",
  email: "Contact@Exemple.fr",
  siteWeb: "exemple.fr",
  couleurPrincipale: "#0F766E",
  lienAvisGoogle: "",
  assuranceRcPro: "",
  formeJuridique: "SARL au capital de 5 000 €",
  rcs: "RCS Melun 732 829 320",
  directeurPublication: "Camille Martin",
  hebergeur: "Hébergeur Exemple, 1 rue du Serveur, 75000 Paris",
  lienFicheGoogle: "",
  lienPagesJaunes: "https://www.pagesjaunes.fr/pros/12345678",
  lienFacebook: "",
  lienInstagram: "",
};

beforeAll(async () => {
  t = await createTestDb();
  await t.db.insert(users).values([
    { id: owner.id, email: "patron@exemple.fr", fullName: "Patron", role: "proprietaire" },
    { id: employee.id, email: "employe@exemple.fr", role: "employe" },
  ]);
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  await t.db.delete(settings);
  await t.db.delete(serviceAreas);
  await t.db.delete(templates);
  await seedDefaultSettings(t.db);
  await seedDefaultServiceArea(t.db);
  await seedDefaultTemplates(t.db);
});

describe("Société", () => {
  it("enregistre les champs normalisés", async () => {
    expect(await saveCompanySettings(t.db, owner, form(COMPANY))).toEqual({ ok: true, message: "Informations de la société enregistrées." });
    expect(await loadCompany(t.db)).toEqual({
      ...COMPANY,
      siret: "73282932000074",
      email: "contact@exemple.fr",
      siteWeb: "https://exemple.fr/",
      couleurPrincipale: "#0f766e",
    });
  });

  it("refuse un employé, un SIRET faux, un email faux, une couleur et un lien invalides", async () => {
    expect(await saveCompanySettings(t.db, employee, form(COMPANY))).toMatchObject({ ok: false });
    const bad = await saveCompanySettings(
      t.db,
      owner,
      form({ ...COMPANY, nom: " ", siret: "73282932000075", email: "pas-un-email", couleurPrincipale: "rouge", lienAvisGoogle: "javascript:alert(1)", telephone: "12" }),
    );
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(Object.keys(bad.fieldErrors ?? {}).sort()).toEqual(["couleurPrincipale", "email", "lienAvisGoogle", "nom", "siret", "telephone"]);
    expect((await loadCompany(t.db)).nom).toBe("[NOM_SOCIETE]");
  });

  it("un champ absent du formulaire vaut vide ; SIRET facultatif", async () => {
    const result = await saveCompanySettings(t.db, owner, form({ nom: "Seul le nom", couleurPrincipale: "#123456" }));
    expect(result.ok).toBe(true);
    expect(await loadCompany(t.db)).toMatchObject({ nom: "Seul le nom", siret: "", siteWeb: "" });
  });
});

describe("Zone", () => {
  const found: GeocodeResult = {
    lat: 48.5401,
    lng: 2.6602,
    label: "2 Rue Paul Doumer 77000 Melun",
    postcode: "77000",
    city: "Melun",
    citycode: "77288",
    score: 0.95,
    type: "housenumber",
  };

  it("géocode une nouvelle adresse de dépôt et enregistre rayon et communes", async () => {
    const geocoder = createFakeGeocoder(() => found);
    const result = await saveZoneSettings(
      { db: t.db, geocoder },
      owner,
      form({ depotAdresse: "2 rue Paul Doumer Melun", rayonKm: "30,5", communesIncluses: "77152 77288", communesExclues: "77001\n2A004" }),
    );
    expect(result).toEqual({ ok: true, message: "Zone enregistrée. Dépôt : 2 Rue Paul Doumer 77000 Melun (précision : adresse exacte)." });
    expect(geocoder.calls).toEqual([{ address: "2 rue Paul Doumer Melun" }]);
    expect(await loadZone(t.db)).toMatchObject({
      depotLabel: found.label,
      depotLat: found.lat,
      depotLng: found.lng,
      radiusKm: 30.5,
      includedCitycodes: ["77152", "77288"],
      excludedCitycodes: ["77001", "2A004"],
    });
  });

  it("adresse inchangée : aucun appel au géocodage", async () => {
    const zone = await loadZone(t.db);
    const geocoder = createFakeGeocoder(() => found);
    const result = await saveZoneSettings(
      { db: t.db, geocoder },
      owner,
      form({ depotAdresse: zone!.depotLabel!, rayonKm: "20", communesIncluses: "", communesExclues: "" }),
    );
    expect(result).toEqual({ ok: true, message: "Zone enregistrée." });
    expect(geocoder.calls).toEqual([]);
    expect(await loadZone(t.db)).toMatchObject({ depotLat: zone!.depotLat, radiusKm: 20 });
  });

  it("adresse introuvable, service en panne, codes invalides ou contradictoires : rien n'est modifié", async () => {
    const before = await loadZone(t.db);
    const values = { depotAdresse: "Nulle part", rayonKm: "25", communesIncluses: "", communesExclues: "" };

    const notFound = await saveZoneSettings({ db: t.db, geocoder: createFakeGeocoder(() => null) }, owner, form(values));
    expect(notFound).toMatchObject({ ok: false, fieldErrors: { depotAdresse: expect.stringContaining("introuvable") } });

    const down = createFakeGeocoder(() => {
      throw new GeocodingError("Service de géocodage indisponible (HTTP 503).");
    });
    expect(await saveZoneSettings({ db: t.db, geocoder: down }, owner, form(values))).toMatchObject({
      ok: false,
      error: expect.stringContaining("ne répond pas"),
    });

    const codes = await saveZoneSettings(
      { db: t.db, geocoder: createFakeGeocoder(() => found) },
      owner,
      form({ ...values, communesIncluses: "77288 Melun", communesExclues: "77288" }),
    );
    expect(codes).toMatchObject({ ok: false, fieldErrors: { communesIncluses: expect.stringContaining("Melun"), communesExclues: expect.stringContaining("77288") } });

    expect(await saveZoneSettings({ db: t.db, geocoder: createFakeGeocoder(() => found) }, owner, form({ ...values, rayonKm: "0" }))).toMatchObject({
      ok: false,
      fieldErrors: { rayonKm: expect.any(String) },
    });
    expect(await saveZoneSettings({ db: t.db, geocoder: createFakeGeocoder(() => found) }, employee, form(values))).toMatchObject({ ok: false });
    expect(await loadZone(t.db)).toEqual(before);
  });
});

describe("Modèles de messages", () => {
  async function smsTemplate() {
    const all = await loadTemplates(t.db);
    const sms = all.find((x) => x.key === "accuse_reception" && x.channel === "sms");
    if (!sms) throw new Error("modèle de test absent");
    return sms;
  }

  it("liste ordonnée, libellés, aucun pré-approuvé au départ", async () => {
    const all = await loadTemplates(t.db);
    expect(all.length).toBeGreaterThanOrEqual(4);
    expect(all[0]).toMatchObject({ key: "accuse_reception", label: "Accusé de réception", approved: null });
    expect(all.every((x) => x.approved === null)).toBe(true);
    expect(all[0].variables).toContain("prenom");
  });

  it("approuver puis modifier le texte : l'approbation est retirée", async () => {
    const sms = await smsTemplate();
    expect(await decideTemplate(t.db, owner, form({ id: sms.id, seen: sms.seen, decision: "approuver" }), NOW)).toMatchObject({ ok: true });
    const approved = await smsTemplate();
    expect(approved.approved).toEqual({ at: NOW, by: "Patron" });

    // Même texte (fins de ligne Windows) : rien ne change, l'approbation reste.
    expect(await saveTemplate(t.db, owner, form({ id: sms.id, body: `${approved.body.replaceAll("\n", "\r\n")}  ` }))).toEqual({
      ok: true,
      message: "Aucune modification.",
    });
    expect((await smsTemplate()).approved).not.toBeNull();

    const changed = await saveTemplate(t.db, owner, form({ id: sms.id, body: `${approved.body} Bonne journée.` }));
    expect(changed).toEqual({ ok: true, message: expect.stringContaining("n'est plus pré-approuvé") });
    const after = await smsTemplate();
    expect(after.approved).toBeNull();
    expect(after.body.endsWith("Bonne journée.")).toBe(true);
  });

  it("approbation refusée si le texte a changé depuis l'affichage ; retrait", async () => {
    const sms = await smsTemplate();
    await saveTemplate(t.db, owner, form({ id: sms.id, body: "Assistant automatique de {{nom_societe}} : bonjour {{prenom}}." }));
    expect(await decideTemplate(t.db, owner, form({ id: sms.id, seen: sms.seen, decision: "approuver" }), NOW)).toMatchObject({
      ok: false,
      error: expect.stringContaining("modifié depuis l'affichage"),
    });
    const fresh = await smsTemplate();
    expect(await decideTemplate(t.db, owner, form({ id: fresh.id, seen: fresh.seen, decision: "approuver" }), NOW)).toMatchObject({ ok: true });
    expect(await decideTemplate(t.db, owner, form({ id: fresh.id, seen: "x", decision: "retirer" }), NOW)).toMatchObject({ ok: true });
    expect((await smsTemplate()).approved).toBeNull();
  });

  it("variables inconnues, accolades mal formées, texte vide, objet d'email obligatoire", async () => {
    const sms = await smsTemplate();
    expect(await saveTemplate(t.db, owner, form({ id: sms.id, body: "Bonjour {{prenom}} {{prix}}" }))).toMatchObject({
      ok: false,
      fieldErrors: { body: "Variable non autorisée : {{prix}}." },
    });
    expect(await saveTemplate(t.db, owner, form({ id: sms.id, body: "Bonjour {{prenom}" }))).toMatchObject({
      ok: false,
      fieldErrors: { body: expect.stringContaining("mal formées") },
    });
    expect(await saveTemplate(t.db, owner, form({ id: sms.id, body: "  \r\n " }))).toMatchObject({ ok: false, fieldErrors: { body: expect.any(String) } });
    expect(await saveTemplate(t.db, owner, form({ id: sms.id, body: "x".repeat(1001) }))).toMatchObject({ ok: false });

    const email = (await loadTemplates(t.db)).find((x) => x.channel === "email");
    expect(await saveTemplate(t.db, owner, form({ id: email!.id, subject: "", body: email!.body }))).toMatchObject({
      ok: false,
      fieldErrors: { subject: expect.any(String) },
    });
    expect((await smsTemplate()).body).toBe(sms.body);
  });

  it("réservé au propriétaire ; modèle inconnu", async () => {
    const sms = await smsTemplate();
    expect(await saveTemplate(t.db, employee, form({ id: sms.id, body: "x" }))).toMatchObject({ ok: false });
    expect(await decideTemplate(t.db, employee, form({ id: sms.id, seen: sms.seen, decision: "approuver" }), NOW)).toMatchObject({ ok: false });
    expect(await saveTemplate(t.db, owner, form({ id: randomUUID(), body: "x" }))).toEqual({ ok: false, error: "Ce modèle n'existe plus." });
    const [row] = await t.db.select().from(templates).where(eq(templates.id, sms.id));
    expect(row.approvedAt).toBeNull();
  });
});
