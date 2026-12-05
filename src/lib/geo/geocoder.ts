import { z } from "zod";
import type { GeoPoint } from "./distance";

/**
 * Géocodage des adresses françaises via la Base Adresse Nationale, servie par le service
 * de géocodage de la Géoplateforme de l'IGN (gratuit, sans clé).
 *
 * Documentation vérifiée le 09/11/2026 :
 * - guide : https://cartes.gouv.fr/aide/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/geocodage/
 *   (ancienne URL geoservices.ign.fr redirigée ; api-adresse.data.gouv.fr est remplacée par ce service) ;
 * - contrat OpenAPI : https://data.geopf.fr/geocodage/openapi.yaml (GET /search).
 * Points retenus :
 * - `GET https://data.geopf.fr/geocodage/search` ; paramètres `q` (3 à 200 caractères,
 *   commençant par une lettre ou un chiffre, sinon HTTP 400 « Failed parsing query »),
 *   `index` (address par défaut), `type` (housenumber | street | locality | municipality),
 *   `postcode` et `citycode` (filtres stricts), `limit` (10 par défaut, 50 au plus),
 *   `autocomplete` ("1" par défaut).
 * - Réponse GeoJSON : `features[].geometry.coordinates = [longitude, latitude]` (WGS84) ;
 *   `properties` : label, score, postcode, citycode (INSEE), city, type… Attention : `x`/`y`
 *   sont en Lambert-93 (et non en degrés), on ne les utilise donc pas.
 * - Limite : 50 requêtes par seconde et par adresse IP.
 *
 * Constats sur le service réel (même date) :
 * - adresse complète : `autocomplete=0` donne un score égal ou meilleur ;
 * - code postal seul avec `type=municipality` : garder l'autocomplétion par défaut
 *   (score ≈ 0,86 contre ≈ 0,41 avec `autocomplete=0`).
 *
 * Erreurs : une panne réseau, un délai dépassé, un HTTP 429/5xx ou une réponse au format
 * inattendu LÈVENT une `GeocodingError` (Inngest rejoue l'étape). Un HTTP 400 (requête
 * refusée par le service) ou l'absence de résultat assez sûr renvoient `null`.
 * Les adresses sont des données personnelles : elles ne figurent jamais dans les messages d'erreur.
 */

export type GeocodeQuery = { address?: string | null; postcode?: string | null; city?: string | null };

export type GeocodeResult = GeoPoint & {
  /** Libellé normalisé renvoyé par la BAN (« 2 Rue Paul Doumer 77000 Melun »). */
  label: string;
  postcode: string | null;
  city: string | null;
  /** Code INSEE de la commune. */
  citycode: string | null;
  /** Score de confiance de la BAN (0 à 1). */
  score: number;
  /** housenumber | street | locality | municipality (municipality = centre de la commune). */
  type: string;
};

export interface Geocoder {
  geocode(q: GeocodeQuery): Promise<GeocodeResult | null>;
}

export const GEOPLATEFORME_SEARCH_URL = "https://data.geopf.fr/geocodage/search";
/** Score minimal accepté pour une adresse (en dessous : résultat jugé non fiable → null). */
export const DEFAULT_MIN_SCORE = 0.4;
export const DEFAULT_GEOCODE_TIMEOUT_MS = 5_000;
/** Bornes imposées par le service sur le paramètre `q`. */
const QUERY_MIN_LENGTH = 3;
const QUERY_MAX_LENGTH = 200;

export class GeocodingError extends Error {
  readonly status: number | null;
  constructor(message: string, options: { cause?: unknown; status?: number | null } = {}) {
    super(message, { cause: options.cause });
    this.name = "GeocodingError";
    this.status = options.status ?? null;
  }
}

// ---------------------------------------------------------------------------
// Validation de la réponse (toute réponse d'API externe passe par Zod)
// ---------------------------------------------------------------------------

const optionalText = z
  .string()
  .nullish()
  .transform((v) => (v && v.trim() ? v.trim() : null));

const FeatureSchema = z.object({
  type: z.literal("Feature"),
  geometry: z.object({
    type: z.literal("Point"),
    // GeoJSON : [longitude, latitude] (une éventuelle altitude est ignorée).
    coordinates: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]).rest(z.number()),
  }),
  properties: z.object({
    label: z.string().min(1),
    score: z.number().finite().min(0),
    type: z.string().min(1),
    postcode: optionalText,
    citycode: optionalText,
    city: optionalText,
  }),
});

const SearchResponseSchema = z.object({
  type: z.literal("FeatureCollection"),
  features: z.array(FeatureSchema),
});

type Feature = z.infer<typeof FeatureSchema>;

// ---------------------------------------------------------------------------
// Construction des requêtes
// ---------------------------------------------------------------------------

function cleanText(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

/** Code postal français à 5 chiffres (« 77 000 » → « 77000 »), sinon null. */
export function cleanPostcode(value: string | null | undefined): string | null {
  const compact = (value ?? "").replace(/\s+/g, "");
  return /^\d{5}$/.test(compact) ? compact : null;
}

/**
 * Rend une chaîne acceptable pour `q` : commence par une lettre ou un chiffre,
 * 200 caractères au plus (coupée sur un espace), 3 au moins ; sinon null.
 */
export function sanitizeQuery(raw: string): string | null {
  let q = cleanText(raw).replace(/^[^\p{L}\p{N}]+/u, "");
  if (q.length > QUERY_MAX_LENGTH) {
    q = q.slice(0, QUERY_MAX_LENGTH);
    const lastSpace = q.lastIndexOf(" ");
    if (lastSpace >= QUERY_MIN_LENGTH) q = q.slice(0, lastSpace);
    q = q.trim();
  }
  return q.length >= QUERY_MIN_LENGTH ? q : null;
}

type SearchPlan = { params: Record<string, string> };

/** Requête « adresse » : adresse + code postal + ville (sans répéter ce que l'adresse contient déjà). */
export function buildAddressSearch(query: GeocodeQuery): SearchPlan | null {
  const address = cleanText(query.address);
  if (!address) return null;
  const lower = address.toLowerCase();
  const parts = [address];
  const postcode = cleanPostcode(query.postcode) ?? cleanText(query.postcode);
  if (postcode && !lower.includes(postcode.toLowerCase())) parts.push(postcode);
  const city = cleanText(query.city);
  if (city && !lower.includes(city.toLowerCase())) parts.push(city);
  const q = sanitizeQuery(parts.join(" "));
  if (!q) return null;
  return { params: { q, index: "address", limit: "1", autocomplete: "0" } };
}

/**
 * Requête « commune » : centre de la commune à partir du code postal et/ou de la ville.
 * Le code postal, s'il est valide, sert aussi de filtre strict.
 */
export function buildMunicipalitySearch(query: GeocodeQuery): SearchPlan | null {
  const postcode = cleanPostcode(query.postcode);
  const city = cleanText(query.city);
  const q = sanitizeQuery([postcode ?? "", city].filter(Boolean).join(" "));
  if (!q) return null;
  const params: Record<string, string> = { q, index: "address", type: "municipality", limit: "1" };
  if (postcode) params.postcode = postcode;
  return { params };
}

function toResult(feature: Feature): GeocodeResult {
  const [lng, lat] = feature.geometry.coordinates;
  const p = feature.properties;
  return {
    lat,
    lng,
    label: p.label,
    postcode: p.postcode,
    city: p.city,
    citycode: p.citycode,
    score: p.score,
    type: p.type,
  };
}

// ---------------------------------------------------------------------------
// Client Géoplateforme
// ---------------------------------------------------------------------------

export type GeoplateformeGeocoderOptions = {
  /** Injection pour les tests (aucun réseau en test unitaire). */
  fetch?: typeof fetch;
  /** Score minimal accepté (0,4 par défaut). */
  minScore?: number;
  /** Délai maximal d'une requête, en millisecondes (5 s par défaut). */
  timeoutMs?: number;
  /** URL du service (par défaut, celle de la Géoplateforme). */
  baseUrl?: string;
};

/**
 * Géocodeur Géoplateforme.
 *
 * Stratégie :
 * 1. adresse fournie → recherche d'adresse (adresse + code postal + ville) ;
 * 2. pas d'adresse, ou adresse introuvable / score insuffisant → centre de la commune
 *    (code postal et/ou ville, `type=municipality`). Le champ `type` du résultat vaut alors
 *    `municipality` : la précision est celle de la commune, suffisante pour la zone ;
 * 3. aucun résultat d'un score ≥ minScore → null.
 */
export function createGeoplateformeGeocoder(opts: GeoplateformeGeocoderOptions = {}): Geocoder {
  // Appel via globalThis : un `fetch` détaché de son objet peut lever « Illegal invocation ».
  const fetchImpl: typeof fetch = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const minScore = opts.minScore ?? DEFAULT_MIN_SCORE;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_GEOCODE_TIMEOUT_MS;
  const baseUrl = opts.baseUrl ?? GEOPLATEFORME_SEARCH_URL;

  async function search(plan: SearchPlan): Promise<GeocodeResult | null> {
    const url = `${baseUrl}?${new URLSearchParams(plan.params).toString()}`;
    let json: unknown;
    try {
      const res = await fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      // 400 : requête refusée par le service (texte inexploitable) — rejouer n'y changerait rien.
      if (res.status === 400) return null;
      if (!res.ok) {
        throw new GeocodingError(`Service de géocodage indisponible (HTTP ${res.status}).`, { status: res.status });
      }
      json = await res.json();
    } catch (err) {
      if (err instanceof GeocodingError) throw err;
      const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      throw new GeocodingError(
        timedOut
          ? `Service de géocodage : délai de ${timeoutMs} ms dépassé.`
          : "Service de géocodage injoignable (erreur réseau ou réponse illisible).",
        { cause: err },
      );
    }

    const parsed = SearchResponseSchema.safeParse(json);
    if (!parsed.success) {
      const paths = parsed.error.issues.map((i) => i.path.join(".") || "(racine)").join(", ");
      throw new GeocodingError(`Réponse du service de géocodage au format inattendu (${paths}).`);
    }
    const best = parsed.data.features[0];
    if (!best || best.properties.score < minScore) return null;
    return toResult(best);
  }

  return {
    async geocode(query) {
      const addressPlan = buildAddressSearch(query);
      if (addressPlan) {
        const found = await search(addressPlan);
        if (found) return found;
      }
      const municipalityPlan = buildMunicipalitySearch(query);
      if (municipalityPlan) return search(municipalityPlan);
      return null;
    },
  };
}

/** Géocodeur de test : la réponse est calculée par `resolve`, les requêtes sont mémorisées. */
export function createFakeGeocoder(
  resolve: (q: GeocodeQuery) => GeocodeResult | null,
): Geocoder & { calls: GeocodeQuery[] } {
  const calls: GeocodeQuery[] = [];
  return {
    calls,
    async geocode(q) {
      calls.push({ ...q });
      return resolve(q);
    },
  };
}
