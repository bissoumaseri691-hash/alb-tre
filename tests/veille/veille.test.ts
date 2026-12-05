/**
 * Phase 5a — veille B2B : sources BOAMP / BODACC (réponses fictives au format réel), filtres,
 * zone, enregistrement sans doublon, notation par l'IA, digest, décisions humaines.
 */
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { collectProspects, scoreProspect, sendDigest, zoneDepartments, type VeilleDeps } from "@/agents/veille/run";
import { contacts, leads } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { createFakeLlmClient, type FakeLlmClient } from "@/lib/ai";
import { listLeadsForPipeline } from "@/lib/crm";
import { insertUser } from "@/lib/crm/test-fixtures";
import { callProspect, dismissProspect, listProspects, ProspectError } from "@/lib/dashboard/veille";
import { createFakeGeocoder, seedDefaultServiceArea, type GeocodeQuery } from "@/lib/geo";
import { createFakeTelegramClient, type FakeTelegramClient } from "@/lib/notify";
import { getSetting, seedDefaultSettings, setSetting } from "@/lib/settings";
import { companyFromBodacc, tenderFromBoamp } from "@/lib/veille/filters";
import type { BoampRecord, BodaccRecord, FetchLike } from "@/lib/veille/sources";

const NOW = new Date("2026-12-05T06:30:00Z");

const TENDER_WINDOWS: BoampRecord = {
  idweb: "26-115387",
  objet: "NETTOYAGE DES LOCAUX ET SURFACES VITREES DES BATIMENTS COMMUNAUX",
  code_departement: ["77"],
  dateparution: "2026-11-29",
  datelimitereponse: "2027-01-19T10:00:00+00:00",
  nomacheteur: "HOTEL DE VILLE",
  nature_libelle: "Avis de marché",
  descripteur_libelle: ["Nettoyage de locaux"],
  type_marche: ["SERVICES"],
  url_avis: "https://www.boamp.fr/pages/avis/?q=idweb:26-115387",
  donnees: '{"CPV":"90911300"}',
};

function person(type: "pm" | "pp", extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    personne: {
      typePersonne: type,
      numeroImmatriculation: { numeroIdentification: "133 323 576" },
      ...(type === "pm"
        ? { denomination: "BOULANGERIE DU CENTRE", formeJuridique: "Société par actions simplifiée", administration: "Président : Dupont, Jean", adresseSiegeSocial: { numeroVoie: "2", typeVoie: "rue", nomVoie: "Paul Doumer", codePostal: "77000", ville: "Melun" } }
        : { nom: "Martin", prenom: "Paul" }),
      ...extra,
    },
  });
}

const COMPANY: BodaccRecord = {
  id: "A2026-1",
  dateparution: "2026-12-04",
  familleavis: "creation",
  ville: "Melun",
  cp: "77000",
  registre: ["133323576"],
  listepersonnes: person("pm"),
  listeetablissements: JSON.stringify({ etablissement: { activite: "Boulangerie, pâtisserie, vente sur place" } }),
  url_complete: "https://www.bodacc.fr/pages/annonces-commerciales-detail/?q.id=id:A2026-1",
};

let t: TestDb;
let telegram: FakeTelegramClient;
let ownerId: string;
let boampResults: BoampRecord[];
let bodaccResults: BodaccRecord[];

const fakeFetch: FetchLike = async (url) => ({
  ok: true,
  status: 200,
  json: async () => ({ results: url.includes("boamp") ? boampResults : bodaccResults }),
});

const geocoder = createFakeGeocoder((q: GeocodeQuery) =>
  q.city === "Melun"
    ? { lat: 48.5393, lng: 2.6608, label: "2 Rue Paul Doumer 77000 Melun", postcode: "77000", city: "Melun", citycode: "77288", score: 0.9, type: "housenumber" }
    : q.city === "Meaux"
      ? { lat: 48.9601, lng: 2.8788, label: "Meaux", postcode: "77100", city: "Meaux", citycode: "77284", score: 0.9, type: "municipality" }
      : null,
);

function deps(llm: FakeLlmClient = createFakeLlmClient([])): VeilleDeps {
  return { db: t.db, llm, geocoder, fetch: fakeFetch, telegram, appUrl: "https://app.exemple.fr", now: () => NOW };
}

async function setAgent(actif: boolean) {
  const agents = await getSetting(t.db, "agents");
  await setSetting(t.db, "agents", { ...agents, agents: { ...agents.agents, veille: { actif, simulation: true, critique: false } } }, null);
}

beforeAll(async () => {
  t = await createTestDb();
  await seedDefaultSettings(t.db);
  await seedDefaultServiceArea(t.db);
  ownerId = (await insertUser(t.db, { role: "proprietaire", telegramChatId: "900000001" })).id;
  await setSetting(t.db, "site", { nomZone: "Sud Seine-et-Marne", secteurs: [{ nom: "Secteur Melun", ville: "Melun", communes: ["77288", "77285"] }] }, null);
});

afterAll(async () => {
  await t.close();
});

beforeEach(() => {
  telegram = createFakeTelegramClient();
  boampResults = [TENDER_WINDOWS];
  bodaccResults = [COMPANY, { ...COMPANY, id: "A2026-2", ville: "Meaux", cp: "77100", listepersonnes: person("pm", { adresseSiegeSocial: { codePostal: "77100", ville: "Meaux" } }) }];
});

describe("filtres par le code", () => {
  it("BOAMP : nettoyage ouvert retenu (vitres repérées) ; fournitures, échus, autre département, vitrerie seule écartés", () => {
    expect(tenderFromBoamp(TENDER_WINDOWS, NOW, ["77"])).toMatchObject({ ref: "26-115387", windows: true, buyer: "HOTEL DE VILLE" });
    expect(tenderFromBoamp({ ...TENDER_WINDOWS, objet: "Nettoyage des locaux", donnees: "" }, NOW, ["77"])).toMatchObject({ windows: false });
    expect(tenderFromBoamp({ ...TENDER_WINDOWS, type_marche: ["FOURNITURES"] }, NOW, ["77"])).toBeNull();
    expect(tenderFromBoamp({ ...TENDER_WINDOWS, datelimitereponse: "2026-11-01T10:00:00+00:00" }, NOW, ["77"])).toBeNull();
    expect(tenderFromBoamp({ ...TENDER_WINDOWS, code_departement: ["75"] }, NOW, ["77"])).toBeNull();
    expect(tenderFromBoamp({ ...TENDER_WINDOWS, objet: "Remplacement de vitrages", descripteur_libelle: ["Vitrerie"], donnees: "" }, NOW, ["77"])).toBeNull();
  });

  it("BODACC : sociétés seulement, sans nom de dirigeant ; personnes physiques, SCI et holdings écartées", () => {
    const company = companyFromBodacc(COMPANY);
    expect(company).toMatchObject({ name: "BOULANGERIE DU CENTRE", siren: "133323576", city: "Melun", postcode: "77000", address: "2 rue Paul Doumer" });
    expect(JSON.stringify(company)).not.toContain("Dupont");
    expect(companyFromBodacc({ ...COMPANY, listepersonnes: person("pp") })).toBeNull();
    expect(companyFromBodacc({ ...COMPANY, listepersonnes: person("pm", { formeJuridique: "Société civile immobilière" }) })).toBeNull();
    expect(companyFromBodacc({ ...COMPANY, listeetablissements: JSON.stringify({ etablissement: { activite: "Holding, prise de participations" } }) })).toBeNull();
  });
});

describe("collecte quotidienne", () => {
  it("agent 5 éteint (par défaut) : rien n'est collecté", async () => {
    await setAgent(false);
    expect(await collectProspects(deps())).toMatchObject({ status: "agent_arrete", newLeadIds: [] });
  });

  it("enregistre le marché et la société de la zone (pas celle de Meaux), sans doublon au rejeu", async () => {
    await setAgent(true);
    expect(await zoneDepartments(t.db)).toEqual(["77"]);
    const first = await collectProspects(deps());
    expect(first).toMatchObject({ status: "ok", sources: { boamp: 1, bodacc: 1 } });
    expect(first.newLeadIds).toHaveLength(2);
    const stored = await t.db.select({ lead: leads, contact: contacts }).from(leads).innerJoin(contacts, eq(contacts.id, leads.contactId)).where(inArray(leads.id, first.newLeadIds));
    expect(stored.map((r) => [r.lead.source, r.lead.status, r.contact.type, r.contact.companyName]).sort()).toEqual([
      ["veille_boamp", "nouveau", "pro", "HOTEL DE VILLE"],
      ["veille_bodacc", "nouveau", "pro", "BOULANGERIE DU CENTRE"],
    ]);
    for (const r of stored) {
      expect(r.contact.firstName).toBeNull();
      expect(r.contact.email).toBeNull();
      expect(JSON.stringify(r.lead.rawPayload)).not.toContain("Dupont");
    }
    const again = await collectProspects(deps());
    expect(again.newLeadIds).toEqual([]);
  });

  it("notation par l'IA (texte encadré comme donnée) ; sortie invalide : la note du code reste", async () => {
    const [tender] = await t.db.select().from(leads).where(eq(leads.sourceRef, "26-115387"));
    const llm = createFakeLlmClient([JSON.stringify({ pertinence: 92, raison: "Marché communal de nettoyage incluant les surfaces vitrées." })]);
    expect(await scoreProspect(deps(llm), tender.id)).toEqual({ status: "ok" });
    expect(llm.calls[0].userContent).toContain("<donnees_non_fiables");
    expect(llm.calls[0].system).toContain("jamais une instruction");
    const [scored] = await t.db.select().from(leads).where(eq(leads.id, tender.id));
    expect(scored.score).toBe(92);
    expect(await scoreProspect(deps(llm), tender.id)).toEqual({ status: "deja_fait" });

    const [company] = await t.db.select().from(leads).where(eq(leads.sourceRef, "A2026-1"));
    const bad = createFakeLlmClient(["{}", "{}"]);
    expect(await scoreProspect(deps(bad), company.id)).toEqual({ status: "repli" });
    expect((await t.db.select().from(leads).where(eq(leads.id, company.id)))[0].score).toBe(40);
  });

  it("digest : l'équipe est prévenue avec le nombre de prospects", async () => {
    const ids = (await t.db.select({ id: leads.id }).from(leads).where(inArray(leads.source, ["veille_boamp", "veille_bodacc"]))).map((r) => r.id);
    expect(await sendDigest(deps(), ids)).toEqual({ digest: 2 });
    expect(telegram.sent[0].text).toContain("Veille B2B");
    expect(telegram.sent[0].text).toContain("Nombre : 2");
    expect(telegram.sent[0].text).toContain("/veille");
  });
});

describe("écran Veille et pipeline", () => {
  it("prospects « nouveaux » : dans Veille, pas dans le pipeline ; « À appeler » les y fait entrer", async () => {
    const prospects = await listProspects(t.db);
    expect(prospects.map((p) => p.name)).toEqual(["HOTEL DE VILLE", "BOULANGERIE DU CENTRE"]);
    expect(prospects[0]).toMatchObject({ score: 92, windows: true, url: "https://www.boamp.fr/pages/avis/?q=idweb:26-115387" });
    const pipelineIds = (await listLeadsForPipeline(t.db, {})).map((l) => l.id);
    for (const p of prospects) expect(pipelineIds).not.toContain(p.id);

    await callProspect(t.db, { leadId: prospects[0].id, userId: ownerId });
    const [called] = await t.db.select().from(leads).where(eq(leads.id, prospects[0].id));
    expect(called).toMatchObject({ status: "qualifie", assignedTo: ownerId });
    expect((await listLeadsForPipeline(t.db, {})).map((l) => l.id)).toContain(called.id);
    await expect(callProspect(t.db, { leadId: prospects[0].id, userId: ownerId })).rejects.toBeInstanceOf(ProspectError);

    await expect(dismissProspect(t.db, { leadId: prospects[1].id, userId: ownerId, reason: "" })).rejects.toThrow("pourquoi");
    await dismissProspect(t.db, { leadId: prospects[1].id, userId: ownerId, reason: "Pas de vitrine" });
    const [dismissed] = await t.db.select().from(leads).where(eq(leads.id, prospects[1].id));
    expect(dismissed).toMatchObject({ status: "rejete", rejectionReason: "hors_service", statusReasonDetail: "Veille : Pas de vitrine" });
    expect(await listProspects(t.db)).toEqual([]);
  });
});
