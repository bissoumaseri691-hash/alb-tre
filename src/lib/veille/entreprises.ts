/**
 * Enrichissement des prospects de la veille (SPEC « Agent 5 ») par l'API Recherche
 * d'entreprises (DINUM, https://recherche-entreprises.api.gouv.fr, publique, sans clé).
 * Documentation officielle lue le 5 décembre 2026 (OpenAPI 1.0.0, /docs/ et /openapi.json),
 * format vérifié sur l'API elle-même :
 * - `GET /search?q=<SIREN>&minimal=true&include=siege` : recherche directe par SIREN ;
 *   `minimal` retire les champs secondaires, dont les DIRIGEANTS (données minimales : aucune
 *   personne n'est lue ni enregistrée) ;
 * - 7 requêtes par seconde au plus par adresse IP ; au-delà : HTTP 429 et en-tête `Retry-After` ;
 *   un `User-Agent` explicite est recommandé ;
 * - champs utilisés : `activite_principale` (NAF rév. 2, « 47.73Z »), `tranche_effectif_salarie`
 *   (codes INSEE), `categorie_entreprise` (PME, ETI, GE), `etat_administratif` (A active,
 *   C cessée), `nature_juridique` (catégorie juridique INSEE ; « 1… » = entrepreneur individuel,
 *   une personne physique), `nombre_etablissements_ouverts`, `siege`, et
 *   `opposition_diffusion_commerciale` : `true` quand l'entreprise s'est opposée à la
 *   réutilisation de ses données à des fins de prospection commerciale (RGPD art. 21 § 2,
 *   art. R.123-320 du Code de commerce). Une telle entreprise n'est JAMAIS retenue.
 *
 * À surveiller : la NAF 2025 entre en vigueur dans Sirene en 2027 (l'API donne déjà
 * `activite_principale_naf25`). Les filtres lisent la NAF rév. 2 ; à revoir si l'API bascule.
 */
import { z } from "zod";
import { VeilleSourceError, type FetchLike } from "./sources";

export const RECHERCHE_ENTREPRISES_URL = "https://recherche-entreprises.api.gouv.fr/search";
export const ANNUAIRE_SOURCE = "Annuaire des entreprises";
const TIMEOUT_MS = 15_000;
/** Attente maximale acceptée après un refus pour excès de requêtes (HTTP 429). */
const MAX_RETRY_AFTER_MS = 10_000;
/** Client générique et descriptif, sans nom de société ni adresse de contact. */
const USER_AGENT = "crm-veille-b2b/1.0 (enrichissement de prospects professionnels)";
/** Lien public vers la fiche d'une entreprise (Annuaire des entreprises, data.gouv). */
export const annuaireUrl = (siren: string) => `https://annuaire-entreprises.data.gouv.fr/entreprise/${siren}`;

/** Libellés officiels des tranches d'effectif (dépôt de l'API, `app/labels/tranches-effectifs.json`). */
export const EFFECTIF_LABELS: Record<string, string> = {
  NN: "Sans salarié",
  "00": "0 salarié (en a employé dans l'année)",
  "01": "1 ou 2 salariés",
  "02": "3 à 5 salariés",
  "03": "6 à 9 salariés",
  "11": "10 à 19 salariés",
  "12": "20 à 49 salariés",
  "21": "50 à 99 salariés",
  "22": "100 à 199 salariés",
  "31": "200 à 249 salariés",
  "32": "250 à 499 salariés",
  "41": "500 à 999 salariés",
  "42": "1 000 à 1 999 salariés",
  "51": "2 000 à 4 999 salariés",
  "52": "5 000 à 9 999 salariés",
  "53": "10 000 salariés et plus",
};

export const trimmedText = z.string().nullish().transform((v) => (v && v.trim() ? v.trim() : null));

const SiegeSchema = z.object({
  siret: trimmedText,
  adresse: trimmedText,
  code_postal: trimmedText,
  commune: trimmedText,
  libelle_commune: trimmedText,
  latitude: z.union([z.string(), z.number()]).nullish(),
  longitude: z.union([z.string(), z.number()]).nullish(),
});

const ResultSchema = z.object({
  siren: z.string(),
  nom_complet: trimmedText,
  nom_raison_sociale: trimmedText,
  activite_principale: trimmedText,
  tranche_effectif_salarie: trimmedText,
  categorie_entreprise: trimmedText,
  etat_administratif: trimmedText,
  nature_juridique: trimmedText,
  nombre_etablissements_ouverts: z.number().int().nullish(),
  siege: SiegeSchema.nullish(),
  opposition_diffusion_commerciale: z.boolean().nullish(),
});

const PayloadSchema = z.object({ results: z.array(ResultSchema) });

/** Ce que la veille garde d'une entreprise : aucune personne, seulement la société. */
export type CompanyFacts = {
  siren: string;
  nom: string | null;
  /** Code NAF rév. 2 (« 47.73Z »). */
  naf: string | null;
  /** Code INSEE de tranche d'effectif (« 02 ») et son libellé. */
  effectif: string | null;
  effectifLibelle: string | null;
  /** PME, ETI ou GE. */
  categorie: string | null;
  natureJuridique: string | null;
  active: boolean;
  etablissementsOuverts: number | null;
  siege: { siret: string | null; adresse: string | null; codePostal: string | null; citycode: string | null; ville: string | null; lat: number | null; lng: number | null } | null;
  /** true seulement si l'API l'indique : opposition à la prospection commerciale. */
  oppositionProspection: boolean;
  /** Date de lecture (ISO). */
  luLe: string;
};

export function coordinate(v: string | number | null | undefined, max: number): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && Math.abs(n) <= max ? n : null;
}

export type CompanyLookupDeps = {
  fetch: FetchLike;
  now: () => Date;
  /** Attente injectée (tests) ; par défaut un vrai délai. */
  sleep?: (ms: number) => Promise<void>;
};

async function request(fetchImpl: FetchLike, url: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { signal: controller.signal, headers: { accept: "application/json", "user-agent": USER_AGENT } });
    return { status: res.status, ok: res.ok, retryAfter: res.headers?.get("retry-after") ?? null, json: res.ok ? await res.json() : null };
  } catch (err) {
    throw new VeilleSourceError(ANNUAIRE_SOURCE, err instanceof Error && err.name === "AbortError" ? "délai dépassé" : "service injoignable");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Lecture d'une adresse de l'API (JSON). Un refus pour excès de requêtes est rejoué une fois
 * après le délai demandé (10 s au plus) ; tout autre échec lève une `VeilleSourceError`.
 */
export async function annuaireGet(deps: CompanyLookupDeps, url: string): Promise<unknown> {
  let res = await request(deps.fetch, url);
  if (res.status === 429) {
    const seconds = Number(res.retryAfter);
    const wait = Math.min(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 1000, MAX_RETRY_AFTER_MS);
    await (deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))))(wait);
    res = await request(deps.fetch, url);
  }
  if (res.status === 429) throw new VeilleSourceError(ANNUAIRE_SOURCE, "trop de requêtes, réessayer plus tard");
  if (!res.ok) throw new VeilleSourceError(ANNUAIRE_SOURCE, `réponse HTTP ${res.status}`);
  return res.json;
}

/** Fiche d'une entreprise par son SIREN, ou null (inconnue de l'annuaire, ou non diffusible). */
export async function fetchCompanyBySiren(deps: CompanyLookupDeps, siren: string): Promise<CompanyFacts | null> {
  if (!/^\d{9}$/.test(siren)) return null;
  const params = new URLSearchParams({ q: siren, minimal: "true", include: "siege", per_page: "5" });
  const json = await annuaireGet(deps, `${RECHERCHE_ENTREPRISES_URL}?${params}`);
  const parsed = PayloadSchema.safeParse(json);
  if (!parsed.success) throw new VeilleSourceError(ANNUAIRE_SOURCE, "réponse inattendue");
  // Recherche textuelle : on ne garde que la fiche dont le SIREN est exactement celui demandé.
  const r = parsed.data.results.find((x) => x.siren === siren);
  if (!r) return null;
  const s = r.siege ?? null;
  return {
    siren,
    nom: (r.nom_complet ?? r.nom_raison_sociale)?.slice(0, 200) ?? null,
    naf: r.activite_principale,
    effectif: r.tranche_effectif_salarie,
    effectifLibelle: r.tranche_effectif_salarie ? (EFFECTIF_LABELS[r.tranche_effectif_salarie] ?? null) : null,
    categorie: r.categorie_entreprise,
    natureJuridique: r.nature_juridique,
    active: r.etat_administratif !== "C",
    etablissementsOuverts: r.nombre_etablissements_ouverts ?? null,
    siege: s
      ? { siret: s.siret, adresse: s.adresse?.slice(0, 300) ?? null, codePostal: s.code_postal, citycode: s.commune, ville: s.libelle_commune, lat: coordinate(s.latitude, 90), lng: coordinate(s.longitude, 180) }
      : null,
    oppositionProspection: r.opposition_diffusion_commerciale === true,
    luLe: deps.now().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Filtres par le code (réglage `veille`) — fonctions pures
// ---------------------------------------------------------------------------

export type NafEntry = { code: string; libelle: string };
export type NafRules = { nafCibles: readonly NafEntry[]; nafExclus: readonly NafEntry[]; ecarterSansSalarie: boolean };
export type NafMatch = { verdict: "cible" | "exclu" | "neutre"; libelle: string | null };

/** « 47.73Z », « 4773z », « 47.7 » → « 4773Z », « 477 » : comparaison par préfixe. */
const normalizeNaf = (code: string) => code.replace(/[.\s]/g, "").toUpperCase();

function longestPrefix(naf: string, entries: readonly NafEntry[]): NafEntry | null {
  let best: NafEntry | null = null;
  for (const e of entries) {
    const prefix = normalizeNaf(e.code);
    if (prefix && naf.startsWith(prefix) && (!best || prefix.length > normalizeNaf(best.code).length)) best = e;
  }
  return best;
}

/** Une exclusion l'emporte toujours sur un ciblage (« 47.91 vente à distance » dans « 47 commerce »). */
export function matchNaf(naf: string | null, rules: Pick<NafRules, "nafCibles" | "nafExclus">): NafMatch {
  if (!naf) return { verdict: "neutre", libelle: null };
  const code = normalizeNaf(naf);
  const excluded = longestPrefix(code, rules.nafExclus);
  if (excluded) return { verdict: "exclu", libelle: excluded.libelle };
  const target = longestPrefix(code, rules.nafCibles);
  return target ? { verdict: "cible", libelle: target.libelle } : { verdict: "neutre", libelle: null };
}

/** Fiche de l'annuaire gardée avec le prospect (`raw_payload.veille.entreprise`). */
export type CompanyEnrichment = CompanyFacts & { nafVerdict: NafMatch["verdict"]; nafLibelle: string | null };

export type ScreeningRejection = "opposition" | "cessee" | "personne_physique" | "naf_exclu" | "sans_salarie";

export const SCREENING_LABELS: Record<ScreeningRejection, string> = {
  opposition: "opposée à la prospection commerciale (registre national des entreprises)",
  cessee: "entreprise cessée",
  personne_physique: "entrepreneur individuel (personne physique)",
  naf_exclu: "activité exclue par vos réglages",
  sans_salarie: "sans salarié (exclu par vos réglages)",
};

/** Décision du code sur une fiche de l'annuaire : garder (avec l'activité reconnue) ou écarter. */
export function screenCompany(facts: CompanyFacts, rules: NafRules): { keep: true; naf: NafMatch } | { keep: false; reason: ScreeningRejection } {
  if (facts.oppositionProspection) return { keep: false, reason: "opposition" };
  if (!facts.active) return { keep: false, reason: "cessee" };
  if (facts.natureJuridique?.startsWith("1")) return { keep: false, reason: "personne_physique" };
  const naf = matchNaf(facts.naf, rules);
  if (naf.verdict === "exclu") return { keep: false, reason: "naf_exclu" };
  if (rules.ecarterSansSalarie && (facts.effectif === "NN" || facts.effectif === "00")) return { keep: false, reason: "sans_salarie" };
  return { keep: true, naf };
}

/** Points ajoutés à la note du code : activité ciblée, puis taille (plus de vitres à entretenir). */
export function enrichmentBonus(facts: CompanyFacts, naf: NafMatch): number {
  const size = facts.effectif && /^\d\d$/.test(facts.effectif) ? Number(facts.effectif) : 0;
  return (naf.verdict === "cible" ? 20 : 0) + (size >= 11 ? 10 : size >= 1 ? 5 : 0);
}
