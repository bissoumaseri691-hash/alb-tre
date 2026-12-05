/**
 * Saisie manuelle d'une demande : écriture complète en une transaction, double envoi sans
 * doublon, consentement seulement s'il est déclaré, assignation (employé → lui-même),
 * localisation qui ne bloque jamais la saisie, règles d'appel selon l'origine.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isInboundLead } from "@/agents/collecte/context";
import { contacts, leadEvents, leads, serviceAreas, settings, users } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import type { CurrentUser } from "@/lib/auth/types";
import { loadLeadView } from "@/lib/dashboard/lead";
import { callPolicy } from "@/lib/dashboard/lead-model";
import { createManualLead, newLeadCreatedHref, parseNewLead, type NewLeadDeps } from "@/lib/dashboard/new-lead";
import { GeocodingError, createFakeGeocoder, seedDefaultServiceArea, type GeocodeResult, type Geocoder } from "@/lib/geo";
import { seedDefaultSettings, updateSetting } from "@/lib/settings";

let t: TestDb;
const owner: Pick<CurrentUser, "id" | "role"> = { id: randomUUID(), role: "proprietaire" };
const employee: Pick<CurrentUser, "id" | "role"> = { id: randomUUID(), role: "employe" };
const retired = randomUUID();
const NOW = new Date("2026-12-05T10:00:00.000Z");

const MELUN: GeocodeResult = {
  lat: 48.5401,
  lng: 2.6602,
  label: "2 Rue Paul Doumer 77000 Melun",
  postcode: "77000",
  city: "Melun",
  citycode: "77288",
  score: 0.95,
  type: "housenumber",
};

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

function base(extra: Record<string, string> = {}): Record<string, string> {
  return {
    submissionId: randomUUID(),
    source: "direct",
    clientType: "particulier",
    firstName: "Léa",
    lastName: "Martin",
    phone: "06 12 34 56 78",
    address: "2 rue Paul Doumer",
    postcode: "77000",
    city: "Melun",
    service: "fin_de_bail",
    surfaceM2: "45",
    initialStatus: "nouveau",
    ...extra,
  };
}

function deps(geocoder: Geocoder = createFakeGeocoder(() => MELUN), reportError = vi.fn()): NewLeadDeps & { reportError: ReturnType<typeof vi.fn> } {
  return { db: t.db, geocoder, now: () => NOW, reportError };
}

beforeAll(async () => {
  t = await createTestDb();
  await t.db.insert(users).values([
    { id: owner.id, email: "patron@exemple.fr", fullName: "Patron", role: "proprietaire" },
    { id: employee.id, email: "employe@exemple.fr", fullName: "Alex", role: "employe" },
    { id: retired, email: "ancien@exemple.fr", role: "employe", active: false },
  ]);
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  await t.db.delete(leadEvents);
  await t.db.delete(leads);
  await t.db.delete(contacts);
  await t.db.delete(settings);
  await t.db.delete(serviceAreas);
  await seedDefaultSettings(t.db);
  await updateSetting(t.db, "societe", owner.id, (c) => ({ ...c, nom: "Nettoyage Test" }));
  await seedDefaultServiceArea(t.db);
});

describe("création", () => {
  it("enregistre la demande, l'historique, l'assignation, la note, le statut et la localisation", async () => {
    const d = deps();
    const values = base({
      source: "partenaire",
      sourceDetail: "Agence du Centre",
      consent: "on",
      notes: "Rappeler après 17 h.\nClés chez la gardienne.",
      initialStatus: "qualifie",
      assignedTo: employee.id,
      desiredDateText: "dès que possible",
    });
    const result = await createManualLead(d, owner, form(values));
    expect(result).toMatchObject({ ok: true, created: true, duplicateOf: null, geocode: "ok" });
    if (!result.ok) return;

    const [lead] = await t.db.select().from(leads).where(eq(leads.id, result.leadId));
    expect(lead).toMatchObject({
      source: "partenaire",
      sourceRef: `manuel-${values.submissionId}`,
      status: "qualifie",
      assignedTo: employee.id,
      service: "fin_de_bail",
      surfaceM2: 45,
      desiredDateText: "dès que possible",
      postcode: "77000",
      customerMessage: null,
      receivedAt: NOW,
    });
    expect(lead.qualifiedAt).toEqual(NOW);
    expect(lead.lat).toBeCloseTo(48.5401);
    expect((lead.rawPayload as { answers: Record<string, string> }).answers).toMatchObject({ source: "partenaire", sourceDetail: "Agence du Centre" });
    expect((lead.rawPayload as { answers: Record<string, string> }).answers).not.toHaveProperty("notes");

    const [contact] = await t.db.select().from(contacts).where(eq(contacts.id, lead.contactId));
    expect(contact).toMatchObject({ firstName: "Léa", lastName: "Martin", phoneE164: "+33612345678", consentChannel: "saisie_manuelle", consentAt: NOW });
    expect(contact.consentText).toContain("Nettoyage Test");

    const events = await t.db.select().from(leadEvents).where(eq(leadEvents.leadId, lead.id));
    const types = events.map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(["recu", "saisie_manuelle", "note_appel", "statut_change", "geocode"]));
    // La localisation n'est pas attribuée à l'agent 1, qui ne traite pas cette demande.
    expect(events.find((e) => e.type === "geocode")).toMatchObject({ actorType: "systeme" });
    const manual = events.find((e) => e.type === "saisie_manuelle");
    expect(manual).toMatchObject({ actorType: "humain", actorId: owner.id, data: { origine: "partenaire", precision: "Agence du Centre", consentement: true } });
    expect(events.find((e) => e.type === "note_appel")?.data).toMatchObject({ note: "Rappeler après 17 h.\nClés chez la gardienne." });
    expect(d.reportError).not.toHaveBeenCalled();
  });

  it("n'enregistre aucun consentement si la case n'est pas cochée", async () => {
    const result = await createManualLead(deps(), owner, form(base()));
    if (!result.ok) throw new Error(result.error);
    const [row] = await t.db
      .select({ consentAt: contacts.consentAt, consentText: contacts.consentText })
      .from(leads)
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(eq(leads.id, result.leadId));
    expect(row).toEqual({ consentAt: null, consentText: null });
  });

  it("ne crée pas deux demandes pour un double envoi du même formulaire", async () => {
    const values = base();
    const first = await createManualLead(deps(), owner, form(values));
    const second = await createManualLead(deps(), owner, form({ ...values, source: "autre" }));
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second).toEqual({ ok: true, leadId: first.leadId, created: false, duplicateOf: null, geocode: null });
    expect(await t.db.select({ id: leads.id }).from(leads)).toHaveLength(1);
    expect(newLeadCreatedHref(second)).toBe(`/leads/${first.leadId}?nouvelle=existante`);
  });

  it("signale une autre demande encore ouverte du même client", async () => {
    const first = await createManualLead(deps(), owner, form(base()));
    const second = await createManualLead(deps(), owner, form(base({ firstName: "Léa", lastName: "", phone: "+33 6 12 34 56 78" })));
    if (!first.ok || !second.ok) throw new Error("création refusée");
    expect(second.duplicateOf).toBe(first.leadId);
    expect(newLeadCreatedHref(second)).toBe(`/leads/${second.leadId}?nouvelle=1&doublon=${first.leadId}&lieu=ok`);
  });

  it("assigne toujours la demande d'un employé à lui-même", async () => {
    const result = await createManualLead(deps(), employee, form(base({ assignedTo: owner.id })));
    if (!result.ok) throw new Error(result.error);
    const [lead] = await t.db.select({ assignedTo: leads.assignedTo }).from(leads).where(eq(leads.id, result.leadId));
    expect(lead.assignedTo).toBe(employee.id);
    // Il la voit, mais ne peut pas relancer l'agent : il ne traite pas les saisies manuelles.
    const view = await loadLeadView(t.db, employee, result.leadId);
    expect(view?.canRelaunch).toBe(false);
  });

  it("refuse un compte désactivé comme destinataire", async () => {
    const result = await createManualLead(deps(), owner, form(base({ assignedTo: retired })));
    expect(result).toEqual({ ok: false, error: "Certains champs sont à corriger.", fieldErrors: { assignedTo: "Ce compte est désactivé : choisissez une autre personne." } });
    expect(await t.db.select({ id: leads.id }).from(leads)).toHaveLength(0);
  });

  it("enregistre la demande même si la localisation échoue", async () => {
    const failing = { async geocode(): Promise<GeocodeResult | null> { throw new GeocodingError("service indisponible"); } };
    const d = deps(failing);
    const result = await createManualLead(d, owner, form(base()));
    expect(result).toMatchObject({ ok: true, created: true, geocode: "erreur" });
    expect(d.reportError).toHaveBeenCalledOnce();
    expect(await t.db.select({ id: leads.id }).from(leads)).toHaveLength(1);
  });

  it("signale une adresse introuvable", async () => {
    const result = await createManualLead(deps(createFakeGeocoder(() => null)), owner, form(base()));
    expect(result).toMatchObject({ ok: true, geocode: "introuvable" });
  });
});

describe("validation", () => {
  it.each([
    [{ phone: "", email: "" }, "phone", "Indiquez au moins un téléphone ou un email."],
    [{ firstName: "", lastName: "" }, "firstName", "Indiquez au moins un prénom, un nom ou le nom de la société."],
    [{ clientType: "pro", companyName: "" }, "companyName", "Indiquez le nom de la société (client professionnel)."],
    [{ postcode: "" }, "postcode", "Indiquez le code postal du lieu d'intervention."],
    [{ postcode: "7700" }, "postcode", undefined],
    [{ service: "" }, "service", "Choisissez une prestation (ou « Autre / je ne sais pas »)."],
    [{ source: "site" }, "source", "Choisissez l'origine de la demande."],
    [{ source: "meta_lead_ads" }, "source", "Choisissez l'origine de la demande."],
    [{ initialStatus: "signe" }, "initialStatus", "Choisissez le statut de départ."],
    [{ submissionId: "abc" }, "submissionId", "Formulaire expiré : rechargez la page."],
    [{ desiredDate: "2026-01-10" }, "desiredDate", undefined],
    [{ email: "pas-un-email" }, "email", undefined],
  ])("refuse %o", async (patch, field, message) => {
    const parsed = parseNewLead(base(patch), NOW);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(Object.keys(parsed.fieldErrors)).toContain(field);
    if (message) expect(parsed.fieldErrors[field as keyof typeof parsed.fieldErrors]).toBe(message);
  });

  it("accepte un professionnel sans prénom ni nom", () => {
    const parsed = parseNewLead(base({ clientType: "pro", companyName: "Syndic Dupont", firstName: "", lastName: "", source: "copro" }), NOW);
    expect(parsed.ok).toBe(true);
  });

  it("ne crée rien quand le formulaire est invalide", async () => {
    const result = await createManualLead(deps(), owner, form(base({ postcode: "" })));
    expect(result.ok).toBe(false);
    expect(await t.db.select({ id: leads.id }).from(leads)).toHaveLength(0);
  });

  it("refuse un rôle sans le droit de saisie", async () => {
    const intruder = { id: randomUUID(), role: "admin" } as unknown as Pick<CurrentUser, "id" | "role">;
    expect(await createManualLead(deps(), intruder, form(base()))).toEqual({ ok: false, error: "Vous n'avez pas le droit de saisir une demande." });
  });
});

describe("origine", () => {
  const particulier = { type: "particulier" as const, phoneE164: "+33612345678", oppositionAt: null };

  it("autorise l'appel d'un particulier seulement s'il a lui-même fait la demande", () => {
    expect(callPolicy({ source: "direct" }, particulier).allowed).toBe(true);
    for (const source of ["partenaire", "copro", "autre"] as const) {
      expect(callPolicy({ source }, particulier)).toEqual({ allowed: false, reason: "demarchage" });
      expect(callPolicy({ source }, { ...particulier, type: "pro" }).allowed).toBe(true);
    }
  });

  it("laisse les saisies manuelles hors du circuit de l'agent 1", () => {
    for (const source of ["direct", "partenaire", "copro", "autre"] as const) expect(isInboundLead({ source })).toBe(false);
    expect(isInboundLead({ source: "site" })).toBe(true);
    expect(isInboundLead({ source: "meta_lead_ads" })).toBe(true);
  });
});
