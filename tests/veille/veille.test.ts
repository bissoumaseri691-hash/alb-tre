/**
 * Phase 5a — veille B2B : sources BOAMP / BODACC (réponses fictives au format réel), filtres,
 * zone, enregistrement sans doublon, notation par l'IA, digest, décisions humaines.
 */
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { collectProspects, scoreProspect, sendDigest, zoneDepartments, type VeilleDeps } from "@/agents/veille/run";
import { contacts, leads } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { createFakeLlmClient, type FakeLlmClient } from "@/lib/ai";
import { listLeadsForPipeline } from "@/lib/crm";
import { insertUser } from "@/lib/crm/test-fixtures";
import { callProspect, dismissProspect, enrichProspect, listProspects, ProspectError } from "@/lib/dashboard/veille";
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

/** Annuaire des entreprises simulé : SIREN → fiche (format réel), « panne » ou absent. */
let annuaire: Record<string, Record<string, unknown> | "panne">;
let annuaireCalls: string[];

const fakeFetch: FetchLike = async (url) => {
  if (url.startsWith("https://recherche-entreprises.api.gouv.fr/")) {
    annuaireCalls.push(url);
    const siren = new URL(url).searchParams.get("q") ?? "";
    if (annuaire[siren] === "panne") throw new TypeError("fetch failed");
    const fiche = annuaire[siren];
    return { ok: true, status: 200, json: async () => ({ results: fiche ? [{ siren, ...fiche }] : [], total_results: fiche ? 1 : 0 }) };
  }
  return { ok: true, status: 200, json: async () => ({ results: url.includes("boamp") ? boampResults : bodaccResults }) };
};

function fiche(over: Record<string, unknown> = {}) {
  return { nom_complet: "SOCIETE", activite_principale: "47.78A", tranche_effectif_salarie: "02", categorie_entreprise: "PME", etat_administratif: "A", nature_juridique: "5710", nombre_etablissements_ouverts: 1, opposition_diffusion_commerciale: false, siege: null, ...over };
}

const geocoder = createFakeGeocoder((q: GeocodeQuery) =>
  q.city === "Melun"
    ? { lat: 48.5393, lng: 2.6608, label: "2 Rue Paul Doumer 77000 Melun", postcode: "77000", city: "Melun", citycode: "77288", score: 0.9, type: "housenumber" }
    : q.city === "Meaux"
      ? { lat: 48.9601, lng: 2.8788, label: "Meaux", postcode: "77100", city: "Meaux", citycode: "77284", score: 0.9, type: "municipality" }
      : null,
);

function deps(llm: FakeLlmClient = createFakeLlmClient([])): VeilleDeps {
  return { db: t.db, llm, geocoder, fetch: fakeFetch, telegram, appUrl: "https://app.exemple.fr", now: () => NOW, sleep: async () => {} };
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
  await setSetting(t.db, "site", { nomZone: "Sud Seine-et-Marne", secteurs: [{ nom: "Secteur Melun", ville: "Melun", communes: ["77288", "77285"] }], afficherTarifs: false, whatsapp: "", devisSousHeures: 0, interventionWeekend: false, debutInterventions: null, afficherVideos: true }, null);
});

afterAll(async () => {
  await t.close();
});

beforeEach(() => {
  telegram = createFakeTelegramClient();
  annuaire = {};
  annuaireCalls = [];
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

/** Société BODACC fictive à Melun (même format que COMPANY), avec son propre SIREN. */
function companyRecord(id: string, siren: string, name: string): BodaccRecord {
  return {
    ...COMPANY,
    id,
    registre: [siren],
    listepersonnes: person("pm", { denomination: name, numeroImmatriculation: { numeroIdentification: siren } }),
    listeetablissements: JSON.stringify({ etablissement: { activite: "Commerce de détail" } }),
  };
}

describe("annuaire des entreprises (5b)", () => {
  it("collecte : fiche lue pour chaque société de la zone ; opposée à la prospection ou activité exclue : jamais retenue", async () => {
    boampResults = [];
    bodaccResults = [
      companyRecord("B5-1", "111111111", "OPTIQUE DU CENTRE"),
      companyRecord("B5-2", "222222222", "SOCIETE OPPOSEE"),
      companyRecord("B5-3", "333333333", "NETTOYAGE CONCURRENT"),
      companyRecord("B5-4", "444444444", "MYSTERE SAS"),
    ];
    annuaire = {
      "111111111": fiche({ nom_complet: "OPTIQUE DU CENTRE" }),
      "222222222": fiche({ opposition_diffusion_commerciale: true }),
      "333333333": fiche({ activite_principale: "81.21Z" }),
    };
    const sleep = vi.fn(async () => {});
    const result = await collectProspects({ ...deps(), sleep });
    expect(result.sources).toMatchObject({ bodacc: 2, annuaire: { enrichies: 1, ecartees: 2, inconnues: 1, panne: null } });
    expect(sleep).toHaveBeenCalledWith(150);
    for (const url of annuaireCalls) {
      expect(new URL(url).searchParams.get("minimal")).toBe("true");
      expect(new URL(url).searchParams.get("include")).toBe("siege");
    }
    const stored = await t.db.select({ lead: leads, contact: contacts }).from(leads).innerJoin(contacts, eq(contacts.id, leads.contactId)).where(inArray(leads.id, result.newLeadIds));
    expect(stored.map((r) => r.contact.companyName).sort()).toEqual(["MYSTERE SAS", "OPTIQUE DU CENTRE"]);
    const optique = stored.find((r) => r.contact.companyName === "OPTIQUE DU CENTRE")!.lead;
    // 40 (activité connue) + 20 (activité ciblée) + 5 (3 à 5 salariés).
    expect(optique.score).toBe(65);
    expect((optique.rawPayload as { veille: { entreprise: unknown } }).veille.entreprise).toMatchObject({ naf: "47.78A", nafVerdict: "cible", effectifLibelle: "3 à 5 salariés", oppositionProspection: false });
    const mystere = stored.find((r) => r.contact.companyName === "MYSTERE SAS")!.lead;
    expect(mystere.score).toBe(40);
    expect((mystere.rawPayload as { veille: { entreprise?: unknown } }).veille.entreprise).toBeUndefined();
  });

  it("annuaire en panne : sociétés gardées sans fiche, plus aucun appel pendant la collecte", async () => {
    boampResults = [];
    bodaccResults = [companyRecord("B5-5", "555555555", "PANNE UN"), companyRecord("B5-6", "666666666", "PANNE DEUX")];
    annuaire = { "555555555": "panne", "666666666": "panne" };
    const reportError = vi.fn();
    const result = await collectProspects({ ...deps(), reportError });
    expect(result.newLeadIds).toHaveLength(2);
    expect(result.sources.annuaire).toMatchObject({ enrichies: 0, panne: "Annuaire des entreprises : service injoignable" });
    expect(annuaireCalls).toHaveLength(1);
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), { source: "veille.annuaire" });
  });

  it("notation : l'IA reçoit l'activité et l'effectif de l'annuaire, jamais de dirigeant", async () => {
    const [optique] = await t.db.select().from(leads).where(eq(leads.sourceRef, "B5-1"));
    const llm = createFakeLlmClient([JSON.stringify({ pertinence: 85, raison: "Opticien avec vitrine en centre-ville." })]);
    expect(await scoreProspect(deps(llm), optique.id)).toEqual({ status: "ok" });
    expect(llm.calls[0].userContent).toContain("47.78A — Commerce de détail (vitrines)");
    expect(llm.calls[0].userContent).toContain("3 à 5 salariés");
    expect(llm.calls[0].userContent).not.toContain("Dupont");
  });

  it("écran : activité ciblée, effectif et lien vers l'annuaire ; « Vérifier dans l'annuaire » complète ou écarte", async () => {
    const prospects = await listProspects(t.db);
    const optique = prospects.find((p) => p.name === "OPTIQUE DU CENTRE")!;
    expect(optique).toMatchObject({
      siren: "111111111",
      annuaireUrl: "https://annuaire-entreprises.data.gouv.fr/entreprise/111111111",
      company: { naf: "47.78A", nafLibelle: "Commerce de détail (vitrines)", cible: true, effectif: "3 à 5 salariés", categorie: "PME" },
    });
    const lookup = { fetch: fakeFetch, now: () => NOW, sleep: async () => {} };

    // Fiche lue à la demande : enregistrée, le prospect reste à décider.
    const panneUn = prospects.find((p) => p.name === "PANNE UN")!;
    expect(panneUn.company).toBeNull();
    annuaire = { "555555555": fiche({ activite_principale: "56.10A" }) };
    expect(await enrichProspect(t.db, lookup, { leadId: panneUn.id, userId: ownerId })).toEqual({ status: "enrichi", nafLibelle: "Restauration" });
    expect((await listProspects(t.db)).find((p) => p.id === panneUn.id)?.company).toMatchObject({ naf: "56.10A", cible: true });

    // Opposée à la prospection : écartée d'office, avec la raison.
    const panneDeux = prospects.find((p) => p.name === "PANNE DEUX")!;
    annuaire = { "666666666": fiche({ opposition_diffusion_commerciale: true }) };
    expect(await enrichProspect(t.db, lookup, { leadId: panneDeux.id, userId: ownerId })).toMatchObject({ status: "ecarte" });
    const [rejected] = await t.db.select().from(leads).where(eq(leads.id, panneDeux.id));
    expect(rejected).toMatchObject({ status: "rejete", rejectionReason: "hors_service" });
    expect(rejected.statusReasonDetail).toContain("opposée à la prospection commerciale");

    // Inconnue de l'annuaire, puis annuaire en panne : rien n'est changé.
    const mystere = prospects.find((p) => p.name === "MYSTERE SAS")!;
    annuaire = {};
    expect(await enrichProspect(t.db, lookup, { leadId: mystere.id, userId: ownerId })).toEqual({ status: "inconnu" });
    annuaire = { "444444444": "panne" };
    await expect(enrichProspect(t.db, lookup, { leadId: mystere.id, userId: ownerId })).rejects.toThrow("service injoignable");
    expect((await t.db.select().from(leads).where(eq(leads.id, mystere.id)))[0].status).toBe("nouveau");
  });
});
