/**
 * Phase 5b — enrichissement par l'API Recherche d'entreprises : requête sans dirigeants,
 * limite de débit, validation de la réponse, filtres par le code (NAF, opposition, taille).
 */
import { describe, expect, it, vi } from "vitest";
import { SETTINGS_DEFAULTS } from "@/lib/settings/schema";
import { enrichmentBonus, fetchCompanyBySiren, matchNaf, screenCompany, type CompanyFacts } from "./entreprises";
import { VeilleSourceError, type FetchLike } from "./sources";

const NOW = new Date("2026-12-05T06:30:00Z");

/** Réponse au format réel de l'API (champs vérifiés le 5 décembre 2026), entreprise fictive. */
function apiResult(over: Record<string, unknown> = {}) {
  return {
    siren: "123456789",
    nom_complet: "OPTIQUE DU CENTRE",
    nom_raison_sociale: "OPTIQUE DU CENTRE",
    activite_principale: "47.78A",
    activite_principale_naf25: "47.74Y",
    tranche_effectif_salarie: "02",
    categorie_entreprise: "PME",
    etat_administratif: "A",
    nature_juridique: "5710",
    nombre_etablissements_ouverts: 1,
    statut_diffusion: "O",
    opposition_diffusion_commerciale: false,
    siege: {
      siret: "12345678900012",
      adresse: "2 RUE PAUL DOUMER 77000 MELUN",
      code_postal: "77000",
      commune: "77288",
      libelle_commune: "MELUN",
      latitude: "48.5393",
      longitude: "2.6608",
      est_siege: true,
    },
    ...over,
  };
}

function fetchReturning(...responses: Array<{ status: number; body?: unknown; retryAfter?: string }>) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const impl: FetchLike = async (url, init) => {
    calls.push({ url, headers: init?.headers ?? {} });
    const r = responses[Math.min(calls.length - 1, responses.length - 1)];
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      json: async () => r.body,
      headers: { get: (name: string) => (name.toLowerCase() === "retry-after" ? (r.retryAfter ?? null) : null) },
    };
  };
  return { impl, calls };
}

describe("fetchCompanyBySiren", () => {
  it("demande la fiche minimale (siège, jamais les dirigeants) avec un User-Agent descriptif", async () => {
    const { impl, calls } = fetchReturning({ status: 200, body: { results: [apiResult()], total_results: 1 } });
    const facts = await fetchCompanyBySiren({ fetch: impl, now: () => NOW }, "123456789");
    const url = new URL(calls[0].url);
    expect(url.origin + url.pathname).toBe("https://recherche-entreprises.api.gouv.fr/search");
    expect(url.searchParams.get("q")).toBe("123456789");
    expect(url.searchParams.get("minimal")).toBe("true");
    expect(url.searchParams.get("include")).toBe("siege");
    expect(calls[0].url).not.toContain("dirigeants");
    expect(calls[0].headers["user-agent"]).toMatch(/veille/);
    expect(facts).toEqual({
      siren: "123456789",
      nom: "OPTIQUE DU CENTRE",
      naf: "47.78A",
      effectif: "02",
      effectifLibelle: "3 à 5 salariés",
      categorie: "PME",
      natureJuridique: "5710",
      active: true,
      etablissementsOuverts: 1,
      siege: { siret: "12345678900012", adresse: "2 RUE PAUL DOUMER 77000 MELUN", codePostal: "77000", citycode: "77288", ville: "MELUN", lat: 48.5393, lng: 2.6608 },
      oppositionProspection: false,
      luLe: NOW.toISOString(),
    });
  });

  it("ne garde que la fiche du SIREN demandé ; SIREN invalide : aucun appel", async () => {
    const { impl, calls } = fetchReturning({ status: 200, body: { results: [apiResult({ siren: "999999999" })] } });
    expect(await fetchCompanyBySiren({ fetch: impl, now: () => NOW }, "123456789")).toBeNull();
    expect(await fetchCompanyBySiren({ fetch: impl, now: () => NOW }, "12345")).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("opposition à la prospection et entreprise cessée sont lues telles quelles", async () => {
    const { impl } = fetchReturning({ status: 200, body: { results: [apiResult({ opposition_diffusion_commerciale: true, etat_administratif: "C" })] } });
    expect(await fetchCompanyBySiren({ fetch: impl, now: () => NOW }, "123456789")).toMatchObject({ oppositionProspection: true, active: false });
  });

  it("HTTP 429 : attend le délai demandé (10 s au plus) puis réessaie une fois", async () => {
    const sleep = vi.fn(async () => {});
    const ok = fetchReturning({ status: 429, retryAfter: "2" }, { status: 200, body: { results: [apiResult()] } });
    expect(await fetchCompanyBySiren({ fetch: ok.impl, now: () => NOW, sleep }, "123456789")).toMatchObject({ siren: "123456789" });
    expect(sleep).toHaveBeenCalledWith(2000);

    const twice = fetchReturning({ status: 429, retryAfter: "3600" });
    await expect(fetchCompanyBySiren({ fetch: twice.impl, now: () => NOW, sleep }, "123456789")).rejects.toThrow("trop de requêtes");
    expect(sleep).toHaveBeenLastCalledWith(10_000);
    expect(twice.calls).toHaveLength(2);
  });

  it("réponse inattendue, erreur HTTP ou réseau : erreur lisible de la source", async () => {
    const odd = fetchReturning({ status: 200, body: { data: [] } });
    await expect(fetchCompanyBySiren({ fetch: odd.impl, now: () => NOW }, "123456789")).rejects.toThrow("Annuaire des entreprises : réponse inattendue");
    const down = fetchReturning({ status: 503 });
    await expect(fetchCompanyBySiren({ fetch: down.impl, now: () => NOW }, "123456789")).rejects.toBeInstanceOf(VeilleSourceError);
    const broken: FetchLike = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(fetchCompanyBySiren({ fetch: broken, now: () => NOW }, "123456789")).rejects.toThrow("service injoignable");
  });
});

const RULES = SETTINGS_DEFAULTS.veille;

function facts(over: Partial<CompanyFacts> = {}): CompanyFacts {
  return {
    siren: "123456789",
    nom: "OPTIQUE DU CENTRE",
    naf: "47.78A",
    effectif: "02",
    effectifLibelle: "3 à 5 salariés",
    categorie: "PME",
    natureJuridique: "5710",
    active: true,
    etablissementsOuverts: 1,
    siege: null,
    oppositionProspection: false,
    luLe: NOW.toISOString(),
    ...over,
  };
}

describe("filtres par le code (réglage veille)", () => {
  it("NAF : préfixe le plus long, écriture libre (points, minuscules) ; l'exclusion l'emporte", () => {
    expect(matchNaf("47.78A", RULES)).toEqual({ verdict: "cible", libelle: "Commerce de détail (vitrines)" });
    expect(matchNaf("10.71C", RULES)).toEqual({ verdict: "cible", libelle: "Boulangeries et pâtisseries" });
    expect(matchNaf("47.91B", RULES)).toEqual({ verdict: "exclu", libelle: "Vente à distance et hors magasin" });
    expect(matchNaf("81.21Z", RULES)).toMatchObject({ verdict: "exclu" });
    expect(matchNaf("25.62B", RULES)).toEqual({ verdict: "neutre", libelle: null });
    expect(matchNaf(null, RULES)).toEqual({ verdict: "neutre", libelle: null });
    const custom = { nafCibles: [{ code: "4778a", libelle: "Opticiens" }, { code: "47", libelle: "Commerce" }], nafExclus: [] };
    expect(matchNaf("47.78A", custom)).toEqual({ verdict: "cible", libelle: "Opticiens" });
  });

  it("jamais retenue : opposition à la prospection, entreprise cessée, entrepreneur individuel, activité exclue", () => {
    expect(screenCompany(facts(), RULES)).toEqual({ keep: true, naf: { verdict: "cible", libelle: "Commerce de détail (vitrines)" } });
    expect(screenCompany(facts({ oppositionProspection: true }), RULES)).toEqual({ keep: false, reason: "opposition" });
    expect(screenCompany(facts({ active: false }), RULES)).toEqual({ keep: false, reason: "cessee" });
    expect(screenCompany(facts({ natureJuridique: "1000" }), RULES)).toEqual({ keep: false, reason: "personne_physique" });
    expect(screenCompany(facts({ naf: "81.21Z" }), RULES)).toEqual({ keep: false, reason: "naf_exclu" });
  });

  it("sans salarié : gardé par défaut, écarté si le réglage le demande (effectif inconnu : gardé)", () => {
    expect(screenCompany(facts({ effectif: "NN" }), RULES)).toMatchObject({ keep: true });
    const strict = { ...RULES, ecarterSansSalarie: true };
    expect(screenCompany(facts({ effectif: "NN" }), strict)).toEqual({ keep: false, reason: "sans_salarie" });
    expect(screenCompany(facts({ effectif: "00" }), strict)).toEqual({ keep: false, reason: "sans_salarie" });
    expect(screenCompany(facts({ effectif: null }), strict)).toMatchObject({ keep: true });
  });

  it("bonus de la note du code : activité ciblée (+20), taille (+5 de 1 à 9 salariés, +10 à partir de 10)", () => {
    const cible = { verdict: "cible" as const, libelle: "x" };
    expect(enrichmentBonus(facts(), cible)).toBe(25);
    expect(enrichmentBonus(facts({ effectif: "12" }), cible)).toBe(30);
    expect(enrichmentBonus(facts({ effectif: "NN" }), { verdict: "neutre", libelle: null })).toBe(0);
    expect(enrichmentBonus(facts({ effectif: "00" }), { verdict: "neutre", libelle: null })).toBe(0);
  });
});
