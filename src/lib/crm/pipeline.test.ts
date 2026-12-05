import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "@/db/testing";
import { contacts, leads } from "@/db/schema";
import { CrmValidationError, listLeadsForPipeline, PIPELINE_LIMIT } from "@/lib/crm";
import { insertContact, insertLead, insertUser, nextSourceRef } from "./test-fixtures";

let t: TestDb;
const ids: Record<string, string> = {};
let employeeId = "";

beforeAll(async () => {
  t = await createTestDb();
  const employee = await insertUser(t.db);
  employeeId = employee.id;

  const jean = await insertContact(t.db, {
    firstName: "Jean",
    lastName: "Dupont",
    email: "Jean.Dupont@Exemple.fr",
    emailNormalized: "jean.dupont@exemple.fr",
    phone: "06 12 34 56 78",
    phoneE164: "+33612345678",
    postcode: "77000",
    city: "Melun",
    distanceKm: 1.25,
  });
  const sci = await insertContact(t.db, {
    type: "pro",
    firstName: "Nadia",
    lastName: "Benali",
    companyName: "SCI Les Tilleuls",
    emailNormalized: "contact@tilleuls.fr",
    phoneE164: "+33160000000",
    postcode: "77240",
    city: "Cesson",
    distanceKm: 4.9,
  });
  const marie = await insertContact(t.db, {
    firstName: "Marie",
    lastName: "Lefèvre",
    emailNormalized: "marie_100%@exemple.fr",
    city: "Savigny-le-Temple",
  });

  ids.jeanMeta = (
    await insertLead(t.db, {
      contactId: jean.id,
      source: "meta_lead_ads",
      segment: "particulier",
      service: "fin_de_bail",
      status: "nouveau",
      receivedAt: new Date("2026-11-01T10:00:00Z"),
      missingFields: ["surface_m2"],
    })
  ).id;
  ids.jeanSite = (
    await insertLead(t.db, {
      contactId: jean.id,
      source: "site",
      segment: "particulier",
      service: "canape",
      status: "qualifie",
      receivedAt: new Date("2026-11-05T10:00:00Z"),
      assignedTo: employee.id,
    })
  ).id;
  ids.sci = (
    await insertLead(t.db, {
      contactId: sci.id,
      source: "site",
      segment: "copropriete",
      service: "parties_communes",
      status: "devis_a_valider",
      receivedAt: new Date("2026-11-03T10:00:00Z"),
      assignedTo: employee.id,
    })
  ).id;
  ids.marie = (
    await insertLead(t.db, {
      contactId: marie.id,
      source: "meta_lead_ads",
      status: "rejete",
      rejectionReason: "hors_zone",
      receivedAt: new Date("2026-11-04T10:00:00Z"),
    })
  ).id;
});

afterAll(async () => {
  await t.close();
});

const idsOf = (rows: Array<{ id: string }>) => rows.map((r) => r.id);

describe("listLeadsForPipeline", () => {
  it("sans filtre : toutes les demandes, de la plus récente à la plus ancienne, avec le contact joint", async () => {
    const rows = await listLeadsForPipeline(t.db, {});
    expect(idsOf(rows)).toEqual([ids.jeanSite, ids.marie, ids.sci, ids.jeanMeta]);
    const card = rows.find((r) => r.id === ids.jeanMeta)!;
    expect(card).toEqual({
      id: ids.jeanMeta,
      status: "nouveau",
      source: "meta_lead_ads",
      segment: "particulier",
      service: "fin_de_bail",
      firstName: "Jean",
      city: "Melun",
      distanceKm: 1.25,
      receivedAt: new Date("2026-11-01T10:00:00Z"),
      assignedTo: null,
      missingFields: ["surface_m2"],
      rejectionReason: null,
    });
    // Données minimales : ni nom de famille, ni email, ni téléphone sur la carte.
    expect(Object.keys(card)).not.toContain("lastName");
    expect(Object.keys(card)).not.toContain("phoneE164");
    expect(rows.find((r) => r.id === ids.marie)).toMatchObject({ rejectionReason: "hors_zone", distanceKm: null });
  });

  it("filtres : source, segment, employé assigné, statuts, et leur combinaison", async () => {
    expect(idsOf(await listLeadsForPipeline(t.db, { source: "meta_lead_ads" }))).toEqual([ids.marie, ids.jeanMeta]);
    expect(idsOf(await listLeadsForPipeline(t.db, { segment: "copropriete" }))).toEqual([ids.sci]);
    expect(idsOf(await listLeadsForPipeline(t.db, { assignedTo: employeeId }))).toEqual([ids.jeanSite, ids.sci]);
    expect(idsOf(await listLeadsForPipeline(t.db, { statuses: ["nouveau", "rejete"] }))).toEqual([ids.marie, ids.jeanMeta]);
    expect(idsOf(await listLeadsForPipeline(t.db, { statuses: [] }))).toHaveLength(4);
    expect(
      idsOf(await listLeadsForPipeline(t.db, { source: "site", assignedTo: employeeId, statuses: ["qualifie"] })),
    ).toEqual([ids.jeanSite]);
    expect(await listLeadsForPipeline(t.db, { source: "partenaire" })).toEqual([]);
  });

  it("recherche : prénom, nom, nom complet, société, ville (sans tenir compte de la casse)", async () => {
    expect(idsOf(await listLeadsForPipeline(t.db, { search: "jean" }))).toEqual([ids.jeanSite, ids.jeanMeta]);
    expect(idsOf(await listLeadsForPipeline(t.db, { search: "DUPONT" }))).toEqual([ids.jeanSite, ids.jeanMeta]);
    expect(idsOf(await listLeadsForPipeline(t.db, { search: "Jean  Dupont" }))).toEqual([ids.jeanSite, ids.jeanMeta]);
    expect(idsOf(await listLeadsForPipeline(t.db, { search: "Dupont Jean" }))).toEqual([ids.jeanSite, ids.jeanMeta]);
    expect(idsOf(await listLeadsForPipeline(t.db, { search: "tilleuls" }))).toEqual([ids.sci]);
    expect(idsOf(await listLeadsForPipeline(t.db, { search: "cesson" }))).toEqual([ids.sci]);
    expect(idsOf(await listLeadsForPipeline(t.db, { search: "lefèvre" }))).toEqual([ids.marie]);
  });

  it("recherche : email (forme normalisée)", async () => {
    expect(idsOf(await listLeadsForPipeline(t.db, { search: "JEAN.DUPONT@exemple.FR" }))).toEqual([ids.jeanSite, ids.jeanMeta]);
    expect(idsOf(await listLeadsForPipeline(t.db, { search: "@tilleuls" }))).toEqual([ids.sci]);
  });

  it("recherche : téléphone dans tous les formats, complet ou partiel", async () => {
    for (const q of ["06 12 34 56 78", "0612345678", "+33 6 12 34 56 78", "06.12.34.56.78", "0612", "34 56 78"]) {
      expect(idsOf(await listLeadsForPipeline(t.db, { search: q })), q).toEqual([ids.jeanSite, ids.jeanMeta]);
    }
    expect(idsOf(await listLeadsForPipeline(t.db, { search: "01 60 00 00 00" }))).toEqual([ids.sci]);
  });

  it("recherche : code postal", async () => {
    expect(idsOf(await listLeadsForPipeline(t.db, { search: "77240" }))).toEqual([ids.sci]);
  });

  it("recherche : les jokers SQL sont pris littéralement", async () => {
    expect(await listLeadsForPipeline(t.db, { search: "%" })).toEqual([]);
    expect(await listLeadsForPipeline(t.db, { search: "_" })).toEqual([]);
    expect(idsOf(await listLeadsForPipeline(t.db, { search: "marie_100%" }))).toEqual([ids.marie]);
  });

  it("recherche vide ou blanche : pas de filtre ; recherche + filtre combinés", async () => {
    expect(await listLeadsForPipeline(t.db, { search: "   " })).toHaveLength(4);
    expect(idsOf(await listLeadsForPipeline(t.db, { search: "jean", source: "site" }))).toEqual([ids.jeanSite]);
    expect(await listLeadsForPipeline(t.db, { search: "inconnu" })).toEqual([]);
  });

  it("filtres invalides refusés", async () => {
    await expect(listLeadsForPipeline(t.db, { source: "tiktok" as never })).rejects.toBeInstanceOf(CrmValidationError);
    await expect(listLeadsForPipeline(t.db, { assignedTo: "x" })).rejects.toBeInstanceOf(CrmValidationError);
    await expect(listLeadsForPipeline(t.db, { statuses: ["ouvert" as never] })).rejects.toBeInstanceOf(CrmValidationError);
  });

  it("ville et distance : celles du lieu de la demande, sinon celles du contact (repli en bloc)", async () => {
    const syndic = await insertContact(t.db, {
      type: "pro",
      firstName: "Zoé",
      companyName: "Syndic Repli",
      postcode: "77000",
      city: "Melun",
      distanceKm: 1.25,
    });
    const base = { contactId: syndic.id, source: "site" as const, status: "nouveau" as const };
    // 1. Demande géocodée sur un autre site que l'adresse du contact.
    const geocoded = await insertLead(t.db, {
      ...base,
      addressRaw: "12 rue de la Gare",
      postcode: "77240",
      city: "Cesson",
      lat: 48.562965,
      lng: 2.597355,
      distanceKm: 4.9,
    });
    // 2. Demande avec un lieu saisi, pas encore géocodée : la distance du contact (autre site)
    //    ne doit PAS être affichée à côté de cette ville.
    const pending = await insertLead(t.db, { ...base, postcode: "77310", city: "Pringy" });
    // 3. Demande sans aucun lieu : repli sur la dernière adresse connue du contact.
    const bare = await insertLead(t.db, base);

    const rows = await listLeadsForPipeline(t.db, { search: "Syndic Repli" });
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(geocoded.id)).toMatchObject({ city: "Cesson", distanceKm: 4.9 });
    expect(byId.get(pending.id)).toMatchObject({ city: "Pringy", distanceKm: null });
    expect(byId.get(bare.id)).toMatchObject({ city: "Melun", distanceKm: 1.25 });
    for (const row of rows) expect(row.distanceKm === null || typeof row.distanceKm === "number").toBe(true);

    // La recherche par ville ou code postal porte sur le lieu affiché.
    expect(idsOf(await listLeadsForPipeline(t.db, { search: "pringy" }))).toEqual([pending.id]);
    expect(idsOf(await listLeadsForPipeline(t.db, { search: "77310" }))).toEqual([pending.id]);
    const melun = idsOf(await listLeadsForPipeline(t.db, { search: "melun" }));
    expect(melun).toContain(bare.id);
    expect(melun).not.toContain(geocoded.id);
    expect(melun).not.toContain(pending.id);

    // Nettoyage : les autres tests de ce fichier comptent les demandes.
    await t.db.delete(contacts).where(eq(contacts.id, syndic.id));
  });

  it(`au plus ${PIPELINE_LIMIT} demandes`, async () => {
    const [c] = await t.db.insert(contacts).values({ firstName: "Volume" }).returning();
    const base = new Date("2026-01-01T00:00:00Z").getTime();
    await t.db.insert(leads).values(
      Array.from({ length: PIPELINE_LIMIT + 5 }, (_, i) => ({
        contactId: c.id,
        source: "autre" as const,
        sourceRef: nextSourceRef(),
        receivedAt: new Date(base + i * 60_000),
      })),
    );
    const rows = await listLeadsForPipeline(t.db, {});
    expect(rows).toHaveLength(PIPELINE_LIMIT);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1].receivedAt.getTime()).toBeGreaterThanOrEqual(rows[i].receivedAt.getTime());
    }
  });
});
