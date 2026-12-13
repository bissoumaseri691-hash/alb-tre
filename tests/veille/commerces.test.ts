/**
 * Agent 5 — commerces déjà installés autour du dépôt (annuaire des entreprises, Sirene) :
 * filtres du code, zone, doublons, panne de l'annuaire, puis parcours complet du matin jusqu'au
 * brouillon à valider.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handleProspectFollowUps } from "@/agents/veille/functions";
import { agentRuns, approvals, contacts, leadEvents, leads, messages, optOuts, serviceAreas, templates, users } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import type { StepTools } from "@/inngest/steps";
import { createFakeLlmClient } from "@/lib/ai";
import { insertUser } from "@/lib/crm/test-fixtures";
import { listProspects } from "@/lib/dashboard/veille";
import { seedDefaultServiceArea } from "@/lib/geo";
import { createFakeEmailProvider, createFakeSmsProvider, type MessagingDeps } from "@/lib/messaging";
import { resetEnvCache, testEnvValues } from "@/lib/messaging/test-fixtures";
import { createFakeTelegramClient } from "@/lib/notify";
import { setSetting, SETTINGS_DEFAULTS } from "@/lib/settings";
import { collectLocalBusinesses, localBusinessFromResult, MAX_DIRECTORY_PAGES_PER_RUN, MAX_PER_ACTIVITY_PER_RUN } from "@/lib/veille/commerces";
import { planAutoProspection } from "@/lib/veille/email-finder";
import { prospectionDraftFor } from "@/lib/veille/prospection";
import type { PageFetch } from "@/lib/veille/site-reader";
import type { FetchLike } from "@/lib/veille/sources";

const APP_URL = "https://app.exemple.fr";
const FRIDAY = new Date("2026-12-11T07:00:00Z");
const SITE = "https://www.fournil-des-remparts.fr";
const ACTIVITIES = new Map([
  ["10.71C", "Boulangeries"],
  ["47.73Z", "Pharmacies"],
]);
const RULES = { nafCibles: SETTINGS_DEFAULTS.veille.nafCibles, nafExclus: SETTINGS_DEFAULTS.veille.nafExclus, ecarterSansSalarie: false };

const DEFAULT_AGENTS = SETTINGS_DEFAULTS.agents;
const AGENTS_ON = {
  ...DEFAULT_AGENTS,
  simulationGlobale: false,
  agents: { ...DEFAULT_AGENTS.agents, veille: { ...DEFAULT_AGENTS.agents.veille, actif: true } },
};

/** Établissement au format de l'API (`matching_etablissements`), à Melun par défaut. */
function etab(o: Record<string, unknown> = {}) {
  return {
    siret: "91234567800015",
    adresse: "12 RUE DES REMPARTS 77000 MELUN",
    code_postal: "77000",
    commune: "77288",
    libelle_commune: "MELUN",
    latitude: "48.5395",
    longitude: "2.6610",
    etat_administratif: "A",
    activite_principale: "10.71C",
    nom_commercial: null,
    liste_enseignes: ["LE FOURNIL DES REMPARTS"],
    statut_diffusion_etablissement: "O",
    est_siege: true,
    ...o,
  };
}

/** Entreprise au format de l'API (`/near_point`, `minimal=true`). */
function unit(o: Record<string, unknown> = {}) {
  return {
    siren: "912345678",
    nom_complet: "SARL MARTIN PAINS",
    nom_raison_sociale: "SARL MARTIN PAINS",
    activite_principale: "10.71C",
    tranche_effectif_salarie: "02",
    categorie_entreprise: "PME",
    etat_administratif: "A",
    nature_juridique: "5499",
    statut_diffusion: "O",
    nombre_etablissements_ouverts: 1,
    opposition_diffusion_commerciale: false,
    matching_etablissements: [etab()],
    ...o,
  };
}

let t: TestDb;
let urls: string[];

/** Annuaire factice : une page par code d'activité, enregistre les adresses lues. */
function directory(pages: Record<string, unknown[]>, opts: { status?: number } = {}): FetchLike {
  return async (url) => {
    urls.push(url);
    if (opts.status) return { ok: false, status: opts.status, json: async () => null };
    const code = new URL(url).searchParams.get("activite_principale") ?? "";
    const results = pages[code] ?? [];
    return { ok: true, status: 200, json: async () => ({ results, total_pages: results.length ? 1 : 0 }) };
  };
}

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

beforeEach(async () => {
  for (const table of [leadEvents, messages, approvals, optOuts, agentRuns, leads, contacts, templates, users, serviceAreas]) await t.db.delete(table);
  await seedDefaultServiceArea(t.db);
  await setSetting(t.db, "societe", { ...SETTINGS_DEFAULTS.societe, nom: "Albâtre" }, null);
  await setSetting(t.db, "agents", AGENTS_ON, null);
  await setSetting(
    t.db,
    "veille",
    {
      ...SETTINGS_DEFAULTS.veille,
      emailsProspectionParJour: 8,
      commercesParJour: 5,
      commercesNaf: [
        { code: "10.71C", libelle: "Boulangeries" },
        { code: "47.73Z", libelle: "Pharmacies" },
      ],
    },
    null,
  );
  urls = [];
});

const collectDeps = (fetch: FetchLike, reportError?: (err: unknown) => void) => ({ db: t.db, fetch, now: () => FRIDAY, sleep: async () => {}, reportError });

describe("filtres du code sur une entreprise de l'annuaire", () => {
  it("retient l'établissement de l'activité demandée, sous son enseigne, et garde la dénomination", () => {
    const verdict = localBusinessFromResult(
      unit({ matching_etablissements: [etab({ siret: "91234567800023", activite_principale: "70.10Z" }), etab()] }),
      ACTIVITIES,
      RULES,
      FRIDAY,
    );
    expect(verdict).toMatchObject({
      keep: true,
      prospect: { source: "veille_sirene", ref: "91234567800015", siren: "912345678", name: "LE FOURNIL DES REMPARTS", legalName: "SARL MARTIN PAINS", activity: "Boulangeries", postcode: "77000", citycode: "77288", lat: 48.5395, lng: 2.661 },
      enrichment: { nafVerdict: "cible", oppositionProspection: false },
    });
  });

  it("écarte l'opposition à la prospection, l'entreprise cessée, l'entrepreneur individuel, le non-diffusible, l'activité exclue", () => {
    const reason = (o: Record<string, unknown>) => {
      const v = localBusinessFromResult(unit(o), ACTIVITIES, RULES, FRIDAY);
      return v.keep ? "garde" : v.reason;
    };
    expect(reason({ opposition_diffusion_commerciale: true })).toBe("opposition");
    expect(reason({ etat_administratif: "C" })).toBe("cessee");
    expect(reason({ nature_juridique: "1000" })).toBe("personne_physique");
    expect(reason({ statut_diffusion: "P" })).toBe("non_diffusible");
    expect(reason({ activite_principale: "81.21Z" })).toBe("naf_exclu");
  });

  it("aucun établissement utilisable : fermé, non diffusible, autre activité, sans coordonnées, SIRET d'une autre entreprise", () => {
    const none = (o: Record<string, unknown>) => localBusinessFromResult(unit({ matching_etablissements: [etab(o)] }), ACTIVITIES, RULES, FRIDAY);
    for (const o of [
      { etat_administratif: "F" },
      { statut_diffusion_etablissement: "P" },
      { activite_principale: "56.10A" },
      { latitude: null },
      { siret: "99999999900011" },
    ]) {
      expect(none(o)).toEqual({ keep: false, reason: "sans_etablissement" });
    }
    expect(localBusinessFromResult({ siren: "x" }, ACTIVITIES, RULES, FRIDAY)).toEqual({ keep: false, reason: "illisible" });
  });

  it("accroche honnête : l'établissement est près de chez nous, sans nom ni commune en capitales", () => {
    const draft = prospectionDraftFor({ source: "veille_sirene", city: "LE MEE-SUR-SEINE", rawPayload: { veille: { name: "LE FOURNIL" } } }, "LE FOURNIL");
    expect(draft).toEqual({ templateKey: "prospection_entreprise", accroche: "Votre établissement est près de chez nous, alors je me permets de vous écrire." });
  });
});

describe("lecture de l'annuaire autour du dépôt", () => {
  it("enregistre les commerces de la zone, jamais deux fois, ni une entreprise déjà connue, ni hors zone", async () => {
    // Entreprise déjà connue (cliente, demande…) : même SIREN chez un contact.
    await t.db.insert(contacts).values({ type: "pro", companyName: "Déjà cliente", siret: "933333333" });
    const fetch = directory({
      "10.71C": [
        unit(),
        unit({ siren: "922222222", opposition_diffusion_commerciale: true, matching_etablissements: [etab({ siret: "92222222200011" })] }),
        unit({ siren: "933333333", matching_etablissements: [etab({ siret: "93333333300011" })] }),
        // Lyon : hors zone.
        unit({ siren: "944444444", matching_etablissements: [etab({ siret: "94444444400011", latitude: "45.76", longitude: "4.83" })] }),
      ],
      "47.73Z": [unit({ siren: "955555555", nom_complet: "PHARMACIE DU MARCHE", activite_principale: "47.73Z", matching_etablissements: [etab({ siret: "95555555500011", activite_principale: "47.73Z", liste_enseignes: null })] })],
    });

    const first = await collectLocalBusinesses(collectDeps(fetch), 10);
    expect(first).toMatchObject({ status: "ok", panne: null, ecartees: 1 });
    expect(first.newLeadIds).toHaveLength(2);

    const rows = await t.db.select({ lead: leads, contact: contacts }).from(leads).innerJoin(contacts, eq(contacts.id, leads.contactId));
    const bakery = rows.find((r) => r.lead.sourceRef === "91234567800015")!;
    expect(bakery.lead).toMatchObject({ source: "veille_sirene", status: "nouveau", segment: "bureaux_commerces", city: "MELUN", postcode: "77000", citycode: "77288" });
    expect(bakery.lead.score).toBe(65);
    expect(bakery.lead.distanceKm).toBeLessThan(1);
    expect(bakery.contact).toMatchObject({ type: "pro", companyName: "LE FOURNIL DES REMPARTS", siret: "91234567800015", email: null });
    expect(rows.find((r) => r.lead.sourceRef === "95555555500011")?.contact.companyName).toBe("PHARMACIE DU MARCHE");

    // Adresse lue : autour du dépôt, rayon de la zone, code exact, sans dirigeants.
    const params = new URL(urls[0]).searchParams;
    expect(Object.fromEntries(params)).toMatchObject({ lat: "48.541332", long: "2.655743", radius: "20", per_page: "25", minimal: "true", include: "matching_etablissements" });
    expect(["10.71C", "47.73Z"]).toContain(params.get("activite_principale"));

    // Le lendemain : rien de nouveau.
    const second = await collectLocalBusinesses(collectDeps(fetch), 10);
    expect(second.newLeadIds).toHaveLength(0);
    expect(await t.db.select().from(leads)).toHaveLength(2);
  });

  /** Commerces distincts d'une activité (SIREN qui commencent par `prefix`). */
  const shops = (prefix: string, naf: string, n: number) =>
    Array.from({ length: n }, (_, i) => {
      const siren = `${prefix}${String(i).padStart(9 - prefix.length, "0")}`;
      return unit({ siren, activite_principale: naf, matching_etablissements: [etab({ siret: `${siren}00011`, activite_principale: naf })] });
    });

  it("activités dans l'ordre de priorité, trois commerces au plus par activité ; nombre demandé et réglage du jour", async () => {
    const pages = { "10.71C": shops("91", "10.71C", 6), "47.73Z": shops("92", "47.73Z", 6) };
    const first = await collectLocalBusinesses(collectDeps(directory(pages)), 16);
    // Réglage : 5 par jour au plus, même si la place du jour est plus grande.
    expect(first.newLeadIds).toHaveLength(5);
    expect(new URL(urls[0]).searchParams.get("activite_principale")).toBe("10.71C");
    const refs = (await t.db.select({ ref: leads.sourceRef }).from(leads)).map((r) => r.ref.slice(0, 2)).sort();
    expect(refs).toEqual(["91", "91", "91", "92", "92"]);
    expect(MAX_PER_ACTIVITY_PER_RUN).toBe(3);

    // Le lendemain, la suite de la première activité d'abord.
    const next = await collectLocalBusinesses(collectDeps(directory(pages)), 1);
    expect(next.newLeadIds).toHaveLength(1);
    const [stored] = await t.db.select({ ref: leads.sourceRef }).from(leads).where(eq(leads.id, next.newLeadIds[0]));
    expect(stored.ref.slice(0, 2)).toBe("91");
  });

  it("rayon des commerces : gardé au-delà de la zone desservie s'il est dans le rayon, jamais dans une commune exclue", async () => {
    // Zone de test : 25 km autour de Melun. Un commerce à 28 km (Nemours) et un autre à 40 km.
    const far = (siren: string, lat: string, commune: string) => unit({ siren, matching_etablissements: [etab({ siret: `${siren}00011`, latitude: lat, longitude: "2.655743", commune })] });
    const pages = { "10.71C": [far("961111111", "48.29", "77333"), far("962222222", "48.18", "77999")] };
    await setSetting(t.db, "veille", { ...SETTINGS_DEFAULTS.veille, commercesParJour: 5, commercesRayonKm: 30, commercesNaf: [{ code: "10.71C", libelle: "Boulangeries" }] }, null);
    const kept = await collectLocalBusinesses(collectDeps(directory(pages)), 5);
    expect(kept.newLeadIds).toHaveLength(1);
    expect(new URL(urls[0]).searchParams.get("radius")).toBe("30");
    const [lead] = await t.db.select().from(leads);
    expect(lead.sourceRef).toBe("96111111100011");
    expect(lead.distanceKm).toBeGreaterThan(25);

    await t.db.delete(leads);
    await t.db.delete(contacts);
    await t.db.update(serviceAreas).set({ excludedCitycodes: ["77333"] });
    expect((await collectLocalBusinesses(collectDeps(directory(pages)), 5)).newLeadIds).toHaveLength(0);
  });

  it("coupé à 0 ; sans zone desservie ; pages bornées", async () => {
    await setSetting(t.db, "veille", { ...SETTINGS_DEFAULTS.veille, commercesParJour: 0 }, null);
    expect(await collectLocalBusinesses(collectDeps(directory({})), 10)).toMatchObject({ status: "coupe", pages: 0 });
    expect(urls).toHaveLength(0);

    await setSetting(t.db, "veille", { ...SETTINGS_DEFAULTS.veille, commercesParJour: 10 }, null);
    // Toujours une page pleine d'entreprises écartées : la lecture s'arrête à la limite du jour.
    const opposed = Array.from({ length: 25 }, () => unit({ opposition_diffusion_commerciale: true }));
    const endless: FetchLike = async (url) => {
      urls.push(url);
      return { ok: true, status: 200, json: async () => ({ results: opposed, total_pages: 400 }) };
    };
    const bounded = await collectLocalBusinesses(collectDeps(endless), 10);
    expect(bounded).toMatchObject({ status: "ok", pages: MAX_DIRECTORY_PAGES_PER_RUN });
    expect(bounded.newLeadIds).toHaveLength(0);

    await t.db.delete(serviceAreas);
    expect(await collectLocalBusinesses(collectDeps(directory({})), 10)).toMatchObject({ status: "sans_zone" });
  });

  it("annuaire en panne : rien d'enregistré, erreur signalée, pas d'exception", async () => {
    const reported: unknown[] = [];
    const result = await collectLocalBusinesses(
      collectDeps(directory({}, { status: 503 }), (err) => reported.push(err)),
      10,
    );
    expect(result).toMatchObject({ status: "ok", pages: 1, panne: "Annuaire des entreprises : réponse HTTP 503" });
    expect(reported).toHaveLength(1);
    expect(await t.db.select().from(leads)).toHaveLength(0);
  });
});

describe("matin : commerces ajoutés à la recherche d'email", () => {
  const PAGES: Record<string, string> = {
    [`${SITE}/`]: `<h1>Le Fournil des Remparts</h1><a href="/mentions-legales">Mentions légales</a>`,
    [`${SITE}/mentions-legales`]: `SARL MARTIN PAINS, SIRET 912 345 678 00015. Écrivez-nous : bonjour@fournil-des-remparts.fr`,
  };
  const fetchPage: PageFetch = async (url) => ({
    status: PAGES[url] ? 200 : 404,
    headers: new Headers({ "content-type": "text/html" }),
    text: async () => PAGES[url] ?? "",
  });

  function morningDeps(fetchDirectory: FetchLike, llm = createFakeLlmClient([], [{ text: SITE }])) {
    const messaging: MessagingDeps = { db: t.db, email: createFakeEmailProvider(), sms: createFakeSmsProvider(), prospectionEmail: createFakeEmailProvider(), now: () => FRIDAY };
    return {
      llm,
      deps: {
        messaging,
        appUrl: APP_URL,
        mailboxReady: true,
        llm,
        fetchPage,
        resolveMx: async () => [{ exchange: "mx00.ionos.fr" }],
        fetchDirectory,
        sleep: async () => {},
        notify: { db: t.db, telegram: createFakeTelegramClient(), appUrl: APP_URL },
      },
    };
  }

  const step: StepTools = { run: async (_id, fn) => fn(), sleepUntil: async () => {}, sendEvent: async () => {} };

  it("place restante : commerce lu, site trouvé, SIRET vérifié, brouillon à valider ; absent de l'écran Veille", async () => {
    await insertUser(t.db, { role: "proprietaire", fullName: "Camille Martin" });
    const { deps, llm } = morningDeps(directory({ "10.71C": [unit()] }));

    expect(await handleProspectFollowUps({ step, deps })).toMatchObject({ recherche: "ok", commerces: 1, cherches: 1, nouveaux: 1 });

    // L'IA reçoit l'enseigne, la dénomination et le SIREN, jamais l'adresse de la rue.
    expect(llm.searches[0].userContent).toContain("LE FOURNIL DES REMPARTS");
    expect(llm.searches[0].userContent).toContain("SARL MARTIN PAINS");
    expect(llm.searches[0].userContent).not.toContain("RUE DES REMPARTS");

    const [msg] = await t.db.select().from(messages);
    expect(msg).toMatchObject({ templateKey: "prospection_entreprise", status: "en_attente_validation" });
    expect(msg.content).toContain("Votre établissement est près de chez nous");
    const [contact] = await t.db.select().from(contacts).where(eq(contacts.siret, "91234567800015"));
    expect(contact.email).toBe("bonjour@fournil-des-remparts.fr");

    // L'écran Veille ne montre pas la réserve de commerces.
    expect((await listProspects(t.db)).map((p) => p.name)).not.toContain("LE FOURNIL DES REMPARTS");
  });

  it("aucune place (plafond atteint) : l'annuaire n'est pas lu", async () => {
    await insertUser(t.db, { role: "proprietaire", fullName: "Camille Martin" });
    await setSetting(t.db, "veille", { ...SETTINGS_DEFAULTS.veille, emailsProspectionParJour: 0 }, null);
    const { deps } = morningDeps(directory({ "10.71C": [unit()] }));
    expect(await handleProspectFollowUps({ step, deps })).toMatchObject({ recherche: "coupe", commerces: 0 });
    expect(urls).toHaveLength(0);
  });

  it("le plan laisse aux commerces la place restante, dans la limite du réglage", async () => {
    await insertUser(t.db, { role: "proprietaire", fullName: "Camille Martin" });
    const { deps } = morningDeps(directory({}));
    // 8 emails par jour → 16 recherches au plus ; réglage : 5 commerces.
    expect(await planAutoProspection(deps)).toMatchObject({ status: "ok", leadIds: [], remaining: 8, commerces: 5 });
    await setSetting(t.db, "veille", { ...SETTINGS_DEFAULTS.veille, emailsProspectionParJour: 1, commercesParJour: 16 }, null);
    expect(await planAutoProspection(deps)).toMatchObject({ remaining: 1, commerces: 2 });
  });
});
