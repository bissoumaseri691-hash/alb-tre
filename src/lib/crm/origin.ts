/**
 * Origine d'une demande du site : d'où vient la personne et sur quelle page elle a rempli le
 * formulaire. Sert à savoir ce qui apporte des demandes (référencement, publicité, bouche à
 * oreille) sans outil de mesure d'audience.
 *
 * Données MINIMALES, et RIEN n'est déposé sur l'appareil du visiteur (pas de cookie ni de
 * stockage local : la page d'arrivée est gardée en mémoire le temps de la visite) :
 * - chemins des pages, sans paramètres ;
 * - paramètres de campagne `utm_*` seulement ;
 * - pour un clic publicitaire, la régie (Google, Meta, Microsoft), jamais l'identifiant du clic ;
 * - site d'origine réduit à son nom de domaine.
 * Enregistrée dans `leads.raw_payload.origin`. Fonctions PURES (testées).
 */
import { z } from "zod";
import { AD_CLICK_PARAMS, UTM_KEYS, type UtmKey } from "./origin-keys";

export { AD_CLICK_PARAMS, UTM_KEYS, type UtmKey } from "./origin-keys";

const path = z.string().max(200).regex(/^\/(?!\/)[^\s?#\\]*$/);
const utmValue = z.string().trim().min(1).max(100);
const host = z
  .string()
  .max(253)
  .regex(/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/);

export const LeadOriginSchema = z.object({
  /** Page où le formulaire a été envoyé. */
  page: path.nullable(),
  /** Première page vue pendant la visite. */
  landing: path.nullable(),
  utm: z.object(Object.fromEntries(UTM_KEYS.map((k) => [k, utmValue.optional()])) as Record<UtmKey, z.ZodOptional<typeof utmValue>>),
  adClick: z.enum(["google", "meta", "microsoft"]).nullable(),
  /** Nom de domaine du site d'où vient la visite (moteur de recherche, réseau social…). */
  referrer: host.nullable(),
});
export type LeadOrigin = z.infer<typeof LeadOriginSchema>;

/** Valeurs brutes envoyées par le formulaire (champs cachés). */
export type RawLeadOrigin = { page?: string | null; landing?: string | null; referrer?: string | null };

const BASE = "https://site.invalid";

function cleanPath(value: string | null | undefined): { path: string | null; params: URLSearchParams } {
  const raw = (value ?? "").trim();
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.length > 2000) return { path: null, params: new URLSearchParams() };
  try {
    const url = new URL(raw, BASE);
    if (url.origin !== BASE) return { path: null, params: new URLSearchParams() };
    const p = path.safeParse(decodeURI(url.pathname));
    return { path: p.success ? p.data : null, params: url.searchParams };
  } catch {
    return { path: null, params: new URLSearchParams() };
  }
}

function cleanHost(value: string | null | undefined, ownHost: string | null): string | null {
  const raw = (value ?? "").trim().toLowerCase().replace(/^www\./, "");
  const parsed = host.safeParse(raw);
  if (!parsed.success) return null;
  const own = ownHost?.toLowerCase().replace(/^www\./, "") ?? null;
  return own && parsed.data === own ? null : parsed.data;
}

/**
 * Origine minimisée à partir des champs cachés du formulaire ; null si rien d'exploitable.
 * `ownHost` : domaine du site (un « site d'origine » égal au nôtre n'en est pas un).
 */
export function parseLeadOrigin(raw: RawLeadOrigin, ownHost: string | null = null): LeadOrigin | null {
  const page = cleanPath(raw.page).path;
  const landing = cleanPath(raw.landing);
  const utm: LeadOrigin["utm"] = {};
  for (const key of UTM_KEYS) {
    const v = utmValue.safeParse(landing.params.get(`utm_${key}`) ?? "");
    if (v.success) utm[key] = v.data.replace(/[\u0000-\u001f\u007f]/g, "");
  }
  let adClick: LeadOrigin["adClick"] = null;
  for (const [param, network] of Object.entries(AD_CLICK_PARAMS)) {
    if (landing.params.has(param)) {
      adClick = network;
      break;
    }
  }
  const origin: LeadOrigin = { page, landing: landing.path, utm, adClick, referrer: cleanHost(raw.referrer, ownHost) };
  const empty = !origin.page && !origin.landing && Object.keys(utm).length === 0 && !adClick && !origin.referrer;
  return empty ? null : origin;
}

/** Relit l'origine enregistrée (`leads.raw_payload.origin`) ; null si absente ou invalide. */
export function readLeadOrigin(rawPayload: unknown): LeadOrigin | null {
  if (typeof rawPayload !== "object" || rawPayload === null) return null;
  const parsed = LeadOriginSchema.safeParse((rawPayload as { origin?: unknown }).origin);
  return parsed.success ? parsed.data : null;
}

const SEARCH_ENGINES: ReadonlyArray<[RegExp, string]> = [
  [/(^|\.)google\.[a-z.]+$/, "Recherche Google"],
  [/(^|\.)bing\.com$/, "Recherche Bing"],
  [/(^|\.)qwant\.com$/, "Recherche Qwant"],
  [/(^|\.)duckduckgo\.com$/, "Recherche DuckDuckGo"],
  [/(^|\.)ecosia\.org$/, "Recherche Ecosia"],
  [/(^|\.)yahoo\.[a-z.]+$/, "Recherche Yahoo"],
  [/(^|\.)(facebook\.com|fb\.com|instagram\.com|l\.messenger\.com)$/, "Facebook / Instagram"],
  [/(^|\.)(pagesjaunes\.fr)$/, "PagesJaunes"],
];

const AD_LABELS: Record<NonNullable<LeadOrigin["adClick"]>, string> = {
  google: "Publicité Google",
  meta: "Publicité Facebook / Instagram",
  microsoft: "Publicité Bing",
};

/** Canal d'arrivée en clair : campagne, publicité, moteur de recherche, site, ou accès direct. */
export function originChannel(origin: LeadOrigin): string {
  if (origin.utm.source) return origin.utm.medium ? `${origin.utm.source} / ${origin.utm.medium}` : origin.utm.source;
  if (origin.adClick) return AD_LABELS[origin.adClick];
  if (origin.referrer) {
    const known = SEARCH_ENGINES.find(([re]) => re.test(origin.referrer ?? ""));
    return known ? known[1] : `Lien depuis ${origin.referrer}`;
  }
  return "Accès direct";
}
