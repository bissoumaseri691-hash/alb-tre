import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { leadEvents, leads, type NewLead } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { insertLead } from "@/lib/crm/test-fixtures";
import { createSignedToken } from "@/lib/messaging/tokens";
import { resetEnvCache, testEnvValues } from "@/lib/messaging/test-fixtures";
import {
  COMPLEMENT_MESSAGES,
  buildComplementView,
  loadComplementPage,
  parseComplement,
  readComplementToken,
  readComplementValues,
  submitComplement,
  type ComplementDeps,
} from "./complement";
import { FIELD_MESSAGES } from "./fields";
import { planComplementFields, type ComplementValues } from "./shared";

const NOW = new Date("2026-12-05T10:00:00Z");

let t: TestDb;

beforeAll(async () => {
  for (const [k, v] of Object.entries(testEnvValues())) vi.stubEnv(k, v);
  resetEnvCache();
  t = await createTestDb();
});

afterAll(async () => {
  await t.close();
  vi.unstubAllEnvs();
  resetEnvCache();
});

function linkFor(leadId: string, issuedAt = NOW): string {
  return createSignedToken({ p: "complement", l: leadId }, 14 * 86400, issuedAt);
}

async function leadToComplete(values: Partial<NewLead> = {}) {
  return insertLead(t.db, {
    status: "a_completer",
    service: "fin_de_bail",
    segment: "particulier",
    missingFields: ["surface_m2", "niveau_salissure"],
    postcode: "77000",
    city: "Melun",
    complementRequestedAt: NOW,
    ...values,
  });
}

type Fakes = ComplementDeps & { emitted: Array<{ leadId: string; eventId: string }>; errors: Array<Record<string, string>> };

function fakeDeps(overrides: Partial<ComplementDeps> = {}): Fakes {
  const emitted: Array<{ leadId: string; eventId: string }> = [];
  const errors: Array<Record<string, string>> = [];
  return {
    db: t.db,
    now: () => NOW,
    emitComplementReceived: async (leadId, eventId) => {
      emitted.push({ leadId, eventId });
    },
    reportError: (_err, context) => {
      errors.push(context);
    },
    emitted,
    errors,
    ...overrides,
  };
}

describe("lien de complément", () => {
  it("renvoie l'identifiant de la demande pour un lien valide", () => {
    const id = crypto.randomUUID();
    expect(readComplementToken(linkFor(id), NOW)).toBe(id);
  });

  it("refuse un lien expiré, modifié ou émis pour un autre usage", () => {
    const id = crypto.randomUUID();
    const expired = createSignedToken({ p: "complement", l: id }, 60, new Date(NOW.getTime() - 120_000));
    expect(readComplementToken(expired, NOW)).toBeNull();
    expect(readComplementToken(`${linkFor(id)}x`, NOW)).toBeNull();
    expect(readComplementToken(createSignedToken({ p: "desinscription", l: id }, 60, NOW), NOW)).toBeNull();
    expect(readComplementToken(createSignedToken({ p: "complement", l: "pas-un-uuid" }, 60, NOW), NOW)).toBeNull();
    expect(readComplementToken(undefined, NOW)).toBeNull();
  });
});

describe("loadComplementPage", () => {
  it("lien invalide ou demande inconnue → « lien invalide »", async () => {
    expect(await loadComplementPage(t.db, "nimporte-quoi", NOW)).toEqual({ kind: "lien_invalide" });
    expect(await loadComplementPage(t.db, linkFor(crypto.randomUUID()), NOW)).toEqual({ kind: "lien_invalide" });
  });

  it("demande qui n'est plus « à compléter » → « déjà complété »", async () => {
    const lead = await leadToComplete({ status: "qualifie" });
    expect(await loadComplementPage(t.db, linkFor(lead.id), NOW)).toEqual({ kind: "deja_complete" });
    const empty = await leadToComplete({ missingFields: [] });
    expect(await loadComplementPage(t.db, linkFor(empty.id), NOW)).toEqual({ kind: "deja_complete" });
  });

  it("formulaire : seules les informations manquantes, dans l'ordre du catalogue", async () => {
    const lead = await leadToComplete({ missingFields: ["niveau_salissure", "surface_m2"] });
    const page = await loadComplementPage(t.db, linkFor(lead.id), NOW);
    expect(page).toMatchObject({
      kind: "formulaire",
      leadId: lead.id,
      view: { missing: ["surface_m2", "niveau_salissure"], serviceDependent: [], serviceLabel: expect.any(String) },
    });
  });
});

describe("buildComplementView", () => {
  it("préremplit uniquement les champs demandés", async () => {
    const lead = await leadToComplete({
      missingFields: ["localisation", "date_souhaitee", "etage_ascenseur"],
      addressRaw: "12 rue des Lilas",
      surfaceM2: 45.5,
      floor: 2,
      hasElevator: true,
      desiredDateText: "fin du mois",
    });
    const view = buildComplementView(lead);
    expect(view.values).toEqual({
      address: "12 rue des Lilas",
      postcode: "77000",
      city: "Melun",
      floor: "2",
      hasElevator: "oui",
    });
    expect(view.desiredDateText).toBe("fin du mois");
  });

  it("prestation inconnue : propose aussi les informations propres à la prestation encore inconnues", async () => {
    const lead = await leadToComplete({ service: null, missingFields: ["service", "localisation"], surfaceM2: 30 });
    const view = buildComplementView(lead);
    expect(view.missing).toEqual(["service", "localisation"]);
    expect(view.serviceDependent).toEqual(["quantite", "niveau_salissure"]);
    expect(view.values.surfaceM2).toBeUndefined();
    expect(view.serviceLabel).toBeNull();
  });
});

describe("parseComplement", () => {
  const view = { missing: ["surface_m2", "niveau_salissure"] as const, serviceDependent: [] };

  it("exige chaque information manquante, avec un message en français", () => {
    const result = parseComplement({ ...view, missing: [...view.missing] }, {}, NOW);
    expect(result).toEqual({
      ok: false,
      fieldErrors: { surfaceM2: FIELD_MESSAGES.surfaceMissing, soilingLevel: FIELD_MESSAGES.soilingMissing },
    });
  });

  it("transforme les valeurs en correctif de fiche, en ignorant les champs non demandés", () => {
    const result = parseComplement(
      { ...view, missing: [...view.missing] },
      { surfaceM2: "52,5", soilingLevel: "tres_sale", quantity: "9", postcode: "75001" },
      NOW,
    );
    expect(result).toEqual({
      ok: true,
      patch: { surfaceM2: 52.5, soilingLevel: "tres_sale" },
      fields: ["surface_m2", "niveau_salissure"],
      serviceUnknown: false,
    });
  });

  it("date : une date précise ou « sans date précise » ; une date passée est refusée", () => {
    const dateView = { missing: ["date_souhaitee" as const], serviceDependent: [] };
    expect(parseComplement(dateView, {}, NOW)).toEqual({
      ok: false,
      fieldErrors: { desiredDate: FIELD_MESSAGES.dateMissing },
    });
    expect(parseComplement(dateView, { desiredDate: "2026-12-10" }, NOW)).toMatchObject({
      ok: true,
      patch: { desiredDate: "2026-12-10", desiredDateText: null },
    });
    expect(parseComplement(dateView, { desiredDateFlex: "des_que_possible" }, NOW)).toMatchObject({
      ok: true,
      patch: { desiredDate: null, desiredDateText: "Dès que possible" },
    });
    expect(parseComplement(dateView, { desiredDate: "2026-11-01" }, NOW)).toEqual({
      ok: false,
      fieldErrors: { desiredDate: FIELD_MESSAGES.datePast },
    });
  });

  it("étage : l'ascenseur n'est exigé qu'au-dessus du rez-de-chaussée", () => {
    const floorView = { missing: ["etage_ascenseur" as const], serviceDependent: [] };
    expect(parseComplement(floorView, {}, NOW)).toEqual({ ok: false, fieldErrors: { floor: FIELD_MESSAGES.floorMissing } });
    expect(parseComplement(floorView, { floor: "4" }, NOW)).toEqual({
      ok: false,
      fieldErrors: { hasElevator: FIELD_MESSAGES.elevatorMissing },
    });
    expect(parseComplement(floorView, { floor: "RDC", hasElevator: "oui" }, NOW)).toMatchObject({
      ok: true,
      patch: { floor: 0, hasElevator: null },
    });
    expect(parseComplement(floorView, { floor: "4", hasElevator: "oui" }, NOW)).toMatchObject({
      ok: true,
      patch: { floor: 4, hasElevator: true },
    });
  });

  it("lieu : code postal obligatoire, adresse et ville facultatives", () => {
    const locView = { missing: ["localisation" as const], serviceDependent: [] };
    expect(parseComplement(locView, { address: "1 rue X" }, NOW)).toEqual({
      ok: false,
      fieldErrors: { postcode: FIELD_MESSAGES.postcodeMissing },
    });
    expect(parseComplement(locView, { postcode: "77 190" }, NOW)).toMatchObject({
      ok: true,
      patch: { addressRaw: null, postcode: "77190", city: null },
    });
  });

  it("prestation choisie : le catalogue dit quelles informations exiger", () => {
    const serviceView = { missing: ["service" as const], serviceDependent: ["quantite" as const, "niveau_salissure" as const] };
    expect(planComplementFields(serviceView, "canape")).toEqual({ shown: ["service", "quantite"], required: ["service", "quantite"] });
    expect(parseComplement(serviceView, { service: "canape" }, NOW)).toEqual({
      ok: false,
      fieldErrors: { quantity: FIELD_MESSAGES.quantityMissing },
    });
    expect(parseComplement(serviceView, { service: "canape", quantity: "2", soilingLevel: "leger" }, NOW)).toEqual({
      ok: true,
      patch: { service: "canape", quantity: 2 },
      fields: ["service", "quantite"],
      serviceUnknown: false,
    });
    expect(parseComplement(serviceView, { service: "autre" }, NOW)).toEqual({
      ok: true,
      patch: {},
      fields: ["service"],
      serviceUnknown: true,
    });
    expect(parseComplement(serviceView, {}, NOW)).toEqual({
      ok: false,
      fieldErrors: { service: FIELD_MESSAGES.serviceMissing },
    });
  });

  it("readComplementValues ne retient que les champs texte du mini-formulaire", () => {
    const form = new FormData();
    form.set("surfaceM2", "40");
    form.set("firstName", "Intrus");
    form.set("token", "abc");
    expect(readComplementValues((name) => form.get(name))).toEqual({ surfaceM2: "40" });
  });
});

describe("submitComplement", () => {
  const values: ComplementValues = { surfaceM2: "52", soilingLevel: "standard" };

  it("met la fiche à jour, note la réception et l'événement, puis émet « complément reçu »", async () => {
    const lead = await leadToComplete();
    const deps = fakeDeps();
    const result = await submitComplement(deps, { token: linkFor(lead.id), values });
    expect(result).toEqual({ ok: true, leadId: lead.id });

    const [updated] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
    expect(updated).toMatchObject({ surfaceM2: 52, soilingLevel: "standard", status: "a_completer" });
    expect(updated.complementReceivedAt).toEqual(NOW);

    const events = await t.db.select().from(leadEvents).where(eq(leadEvents.leadId, lead.id));
    const recu = events.find((e) => e.type === "complement_recu");
    expect(recu).toMatchObject({
      actorType: "systeme",
      actorId: "formulaire_complement",
      data: { champs: ["surface_m2", "niveau_salissure"] },
    });
    expect(JSON.stringify(recu?.data)).not.toContain("52");
    expect(deps.emitted).toEqual([{ leadId: lead.id, eventId: `complement-recu-${lead.id}-${NOW.getTime()}` }]);
  });

  it("enregistre le nouveau lieu saisi (le géocodage précédent est remis à zéro)", async () => {
    const lead = await leadToComplete({
      missingFields: ["localisation"],
      postcode: "99999",
      city: null,
      lat: 1,
      lng: 2,
    });
    const result = await submitComplement(fakeDeps(), {
      token: linkFor(lead.id),
      values: { address: "3 place Saint-Jean", postcode: "77000", city: "Melun" },
    });
    expect(result.ok).toBe(true);
    const [updated] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
    expect(updated).toMatchObject({ addressRaw: "3 place Saint-Jean", postcode: "77000", city: "Melun", lat: null, lng: null });
  });

  it("informations manquantes : erreurs par champ, rien n'est écrit ni émis", async () => {
    const lead = await leadToComplete();
    const deps = fakeDeps();
    const result = await submitComplement(deps, { token: linkFor(lead.id), values: { surfaceM2: "52" } });
    expect(result).toEqual({
      ok: false,
      kind: "erreurs",
      message: COMPLEMENT_MESSAGES.fix,
      fieldErrors: { soilingLevel: FIELD_MESSAGES.soilingMissing },
    });
    const [unchanged] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
    expect(unchanged.surfaceM2).toBeNull();
    expect(unchanged.complementReceivedAt).toBeNull();
    expect(deps.emitted).toEqual([]);
  });

  it("lien invalide, ou demande déjà traitée : rien n'est écrit", async () => {
    const done = await leadToComplete({ status: "qualifie" });
    const deps = fakeDeps();
    expect(await submitComplement(deps, { token: "faux", values })).toEqual({ ok: false, kind: "lien_invalide" });
    expect(await submitComplement(deps, { token: linkFor(done.id), values })).toEqual({ ok: false, kind: "deja_complete" });
    const [unchanged] = await t.db.select().from(leads).where(eq(leads.id, done.id));
    expect(unchanged.surfaceM2).toBeNull();
    expect(deps.emitted).toEqual([]);
  });

  it("deux envois successifs : chacun est enregistré et émis avec son propre identifiant", async () => {
    const lead = await leadToComplete();
    let clock = NOW;
    const deps = fakeDeps({ now: () => clock });
    await submitComplement(deps, { token: linkFor(lead.id), values });
    clock = new Date(NOW.getTime() + 60_000);
    await submitComplement(deps, { token: linkFor(lead.id), values: { surfaceM2: "60", soilingLevel: "standard" } });
    expect(new Set(deps.emitted.map((e) => e.eventId)).size).toBe(2);
    const [updated] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
    expect(updated.surfaceM2).toBe(60);
  });

  it("échec de l'émission : le complément reste enregistré et l'incident est signalé", async () => {
    const lead = await leadToComplete();
    const deps = fakeDeps({
      emitComplementReceived: async () => {
        throw new Error("Inngest indisponible");
      },
    });
    expect(await submitComplement(deps, { token: linkFor(lead.id), values })).toEqual({ ok: true, leadId: lead.id });
    const [updated] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
    expect(updated.complementReceivedAt).toEqual(NOW);
    expect(deps.errors).toEqual([{ source: "formulaire-complement", etape: "emission-evenement" }]);
  });
});
