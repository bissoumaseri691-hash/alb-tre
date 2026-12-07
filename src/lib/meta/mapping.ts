import type { IncomingLead, KnownLeadFields } from "@/lib/crm/types";
import { SERVICES, SERVICE_KEYS, type ContactType, type ServiceKey, type SoilingLevel, type WindowFrequency, type WindowPlace } from "@/lib/domain";
import type { MetaLead } from "./graph";

/**
 * Conversion d'un lead Meta (API Graph) en demande entrante normalisée (`IncomingLead`).
 *
 * Principes :
 * - la correspondance « clé de question Meta -> champ de la fiche » est un RÉGLAGE
 *   (`collecte.correspondanceFormulaireMeta`), jamais du code en dur ; les clés standard de Meta
 *   (full_name, email, phone_number, post_code…) servent de repli ;
 * - on ne remplit `known` que lorsque la réponse est sans ambiguïté (surface lisible, service
 *   reconnu…) ; sinon on laisse vide et l'extraction IA de l'agent 1 décide, à partir de `answers` ;
 * - `answers` conserve TOUTES les réponses brutes (clé -> valeurs jointes), comme prévu par
 *   `IncomingLead` (copiées dans `leads.raw_payload`) ;
 * - le texte du client est une donnée : rien ici ne l'interprète comme une instruction.
 *
 * Consentement : Meta ne renvoie dans `custom_disclaimer_responses` que les réponses aux cases
 * de mention légale (la documentation ne décrit que les cases FACULTATIVES ; une case
 * obligatoire peut ne pas y figurer). Règle retenue :
 * - au moins une case cochée (`is_checked` = "1" ou true) -> consentement daté de la création du lead ;
 * - réponses présentes mais aucune cochée -> `null` ;
 * - aucune réponse du tout -> `null` : le pipeline demandera à un humain de confirmer.
 */

/** Champs cibles reconnus (valeurs possibles du réglage de correspondance). */
export const META_TARGET_FIELDS = [
  "full_name",
  "first_name",
  "last_name",
  "email",
  "phone",
  "postcode",
  "city",
  "address",
  "company_name",
  "siret",
  "client_type",
  "service",
  "type_de_bien",
  "surface_m2",
  "rooms",
  "quantity",
  "soiling_level",
  "date_souhaitee",
  "floor",
  "elevator",
  "frequence",
  "message",
] as const;
export type MetaTargetField = (typeof META_TARGET_FIELDS)[number];

/** Synonymes acceptés dans le réglage (en clé normalisée) -> champ cible. */
const TARGET_ALIASES: Record<string, MetaTargetField> = {
  ...Object.fromEntries(META_TARGET_FIELDS.map((f) => [f, f])),
  nom_complet: "full_name",
  prenom: "first_name",
  nom: "last_name",
  e_mail: "email",
  courriel: "email",
  phone_number: "phone",
  telephone: "phone",
  post_code: "postcode",
  zip_code: "postcode",
  code_postal: "postcode",
  ville: "city",
  street_address: "address",
  adresse: "address",
  raison_sociale: "company_name",
  societe: "company_name",
  entreprise: "company_name",
  type_client: "client_type",
  type_de_client: "client_type",
  prestation: "service",
  property_type: "type_de_bien",
  surface: "surface_m2",
  pieces: "rooms",
  nombre_de_pieces: "rooms",
  quantite: "quantity",
  niveau_salissure: "soiling_level",
  niveau_de_salissure: "soiling_level",
  desired_date: "date_souhaitee",
  etage: "floor",
  ascenseur: "elevator",
  commentaire: "message",
  frequence_souhaitee: "frequence",
  rythme: "frequence",
  frequency: "frequence",
};

/** Champ cible d'une valeur du réglage (nom exact ou synonyme, ex. « code_postal ») ; `null` si inconnu. */
export function resolveMetaTarget(target: string): MetaTargetField | null {
  return TARGET_ALIASES[normalizeKey(target)] ?? null;
}

/** Clés standard des formulaires instantanés de Meta (repli si absentes du réglage). */
const STANDARD_META_KEYS: Record<string, MetaTargetField> = {
  full_name: "full_name",
  first_name: "first_name",
  last_name: "last_name",
  email: "email",
  phone_number: "phone",
  post_code: "postcode",
  zip_code: "postcode",
  city: "city",
  street_address: "address",
  company_name: "company_name",
};

// ---------------------------------------------------------------------------
// Normalisation de texte
// ---------------------------------------------------------------------------

function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** Clé normalisée : minuscules, sans accents, séparateurs -> « _ ». « Code postal ? » -> « code_postal ». */
export function normalizeKey(s: string): string {
  return stripAccents(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** Texte normalisé pour les comparaisons : minuscules, sans accents, mots séparés par une espace. */
function normalizeText(s: string): string {
  return stripAccents(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function clean(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const v = value.replace(/[  ]/g, " ").trim();
  return v === "" ? null : v;
}

// ---------------------------------------------------------------------------
// Analyse des réponses
// ---------------------------------------------------------------------------

const SURFACE_MAX_M2 = 100_000;
/** Unité de surface : m2, m², m 2, mètres carrés, metre carre… */
const SURFACE_UNIT = String.raw`m(?:[eè]tres?)?\s*(?:2|²|carr[eé]s?)`;
/** Nombre : « 45 », « 45,5 », « 45.5 », « 1 200 », « 1.200 », « 1 200,50 ». */
const NUMBER_TOKEN = String.raw`\d{1,3}(?:[ .]\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?`;
/** Fourchette : « 50-60 », « 50 à 60 », « entre 50 et 60 », « 50 m2 ou 60 m2 ». */
const SURFACE_RANGE_RE = new RegExp(
  String.raw`(?:${NUMBER_TOKEN})\s*(?:${SURFACE_UNIT})?\s*(?:-|–|à|a|et|ou|/|~)\s*(?:${NUMBER_TOKEN})`,
);

function toNumber(token: string): number | null {
  let t = token.replace(/\s/g, "");
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(t)) t = t.replace(/\./g, ""); // « 1.200 » : milliers
  t = t.replace(",", ".");
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/**
 * Surface en m² à partir d'une réponse en français : « 45 m2 », « 45,5 », « environ 60m² »,
 * « 1 200 m² », « 80 mètres carrés », « T3 de 65 m2 ». Renvoie `null` si la réponse est ambiguë
 * (fourchette « entre 50 et 60 », plusieurs nombres sans unité, « T3 » seul) ou hors limites :
 * l'IA décidera à partir de la réponse brute conservée dans `answers`.
 */
export function parseSurfaceM2(raw: string | null | undefined): number | null {
  const text = clean(raw);
  if (!text) return null;
  const lower = text.toLowerCase().replace(/\s+/g, " ");
  if (SURFACE_RANGE_RE.test(lower)) return null;

  const withUnit = [...lower.matchAll(new RegExp(String.raw`(${NUMBER_TOKEN})\s*(?:${SURFACE_UNIT})`, "g"))];
  let candidate: string | null = null;
  if (withUnit.length === 1) {
    candidate = withUnit[0][1];
  } else if (withUnit.length === 0) {
    // Sans unité accolée à un nombre : accepté seulement s'il reste un seul nombre une fois
    // les unités retirées (le « 2 » de « m2 » n'est pas une surface).
    const withoutUnits = lower.replace(new RegExp(SURFACE_UNIT, "g"), " ");
    const numbers = [...withoutUnits.matchAll(new RegExp(NUMBER_TOKEN, "g"))];
    if (numbers.length === 1) {
      // Un nombre collé à une lettre (« T3 », « F2 », « 3p ») n'est pas une surface.
      const start = numbers[0].index ?? 0;
      const before = withoutUnits.charAt(start - 1);
      const after = withoutUnits.charAt(start + numbers[0][0].length);
      if (!/\p{L}/u.test(before) && !/\p{L}/u.test(after)) candidate = numbers[0][0];
    }
  }
  if (candidate === null) return null;
  const n = toNumber(candidate);
  if (n === null || n <= 0 || n > SURFACE_MAX_M2) return null;
  return Math.round(n * 100) / 100;
}

/** Correspondances sans ambiguïté « texte normalisé » -> clé du catalogue des services. */
const SERVICE_LOOKUP: ReadonlyMap<string, ServiceKey> = (() => {
  const candidates = new Map<string, ServiceKey | null>();
  const add = (text: string, key: ServiceKey) => {
    const norm = normalizeText(text);
    if (!norm) return;
    const existing = candidates.get(norm);
    // Un même texte pour deux services différents est ambigu : on l'écarte.
    candidates.set(norm, existing === undefined || existing === key ? key : null);
  };
  for (const key of SERVICE_KEYS) {
    add(key, key);
    const label = SERVICES[key].label;
    add(label, key);
    for (const part of label.split("/")) add(part, key);
  }
  const lookup = new Map<string, ServiceKey>();
  for (const [text, key] of candidates) if (key) lookup.set(text, key);
  return lookup;
})();

/**
 * Clé du catalogue des services si la réponse correspond clairement à une clé (« fin_de_bail »,
 * « Fin de bail ») ou à un libellé (« Nettoyage de canapé », « État des lieux »), sans tenir
 * compte de la casse ni des accents. Sinon `null` (l'IA décidera).
 */
export function matchServiceKey(raw: string | null | undefined): ServiceKey | null {
  const text = clean(raw);
  if (!text) return null;
  return SERVICE_LOOKUP.get(normalizeText(text)) ?? null;
}

const PRO_PROPERTY_RE = /\b(bureaux?|commerces?|local commercial|locaux commerciaux|chantiers?)\b/;

/** « pro » seulement si le type de bien le dit explicitement (bureau, commerce, chantier). */
export function contactTypeFromPropertyType(raw: string | null | undefined): ContactType | null {
  const text = clean(raw);
  if (!text) return null;
  return PRO_PROPERTY_RE.test(normalizeText(text)) ? "pro" : null;
}

/** Réponse explicite à « Vous êtes : particulier / professionnel ». */
export function parseClientType(raw: string | null | undefined): ContactType | null {
  const text = clean(raw);
  if (!text) return null;
  const n = normalizeText(text);
  const particulier = /\bparticuliers?\b/.test(n);
  const pro = /\b(pro|pros|professionnels?|entreprises?|societes?|syndic|syndics)\b/.test(n);
  if (particulier === pro) return null;
  return particulier ? "particulier" : "pro";
}

function isValidIsoDate(y: number, m: number, d: number): boolean {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function iso(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Date souhaitée : AAAA-MM-JJ (éventuellement suivie d'une heure) ou JJ/MM/AAAA (ordre français)
 * -> `desiredDate` ; toute autre formulation (« dès que possible ») -> `desiredDateText`.
 */
export function parseDesiredDate(raw: string | null | undefined): { desiredDate: string } | { desiredDateText: string } | null {
  const text = clean(raw);
  if (!text) return null;
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(text);
  if (isoMatch) {
    const [y, m, d] = [Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3])];
    if (isValidIsoDate(y, m, d)) return { desiredDate: iso(y, m, d) };
  }
  const frMatch = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  if (frMatch) {
    const [d, m, y] = [Number(frMatch[1]), Number(frMatch[2]), Number(frMatch[3])];
    if (isValidIsoDate(y, m, d)) return { desiredDate: iso(y, m, d) };
  }
  return { desiredDateText: text.slice(0, 200) };
}

const SMALL_NUMBERS: Record<string, number> = {
  un: 1,
  une: 1,
  deux: 2,
  trois: 3,
  quatre: 4,
  cinq: 5,
  six: 6,
  sept: 7,
  huit: 8,
  neuf: 9,
  dix: 10,
};

/** Un seul entier dans la réponse (chiffres ou « un » à « dix »), sinon `null`. */
function parseSingleInteger(raw: string | null | undefined, min: number, max: number): number | null {
  const text = clean(raw);
  if (!text) return null;
  const n = normalizeText(text);
  // Chiffres lus sur le texte d'origine pour garder le signe (« -1 » : sous-sol).
  const digits = text.match(/-?\d+/g) ?? [];
  let value: number | null = null;
  if (digits.length === 1) {
    value = Number(digits[0]);
  } else if (digits.length === 0) {
    const words = n.split(" ").filter((w) => w in SMALL_NUMBERS);
    if (words.length === 1) value = SMALL_NUMBERS[words[0]];
  }
  if (value === null || !Number.isInteger(value) || value < min || value > max) return null;
  return value;
}

/** Nombre de pièces : « 3 », « T3 », « F2 », « studio » (1). */
export function parseRooms(raw: string | null | undefined): number | null {
  const text = clean(raw);
  if (!text) return null;
  const n = normalizeText(text);
  if (/^studio\b/.test(n)) return 1;
  const tf = /^[tf]\s?(\d{1,2})\b/.exec(n);
  if (tf) {
    const v = Number(tf[1]);
    return v >= 1 && v <= 50 ? v : null;
  }
  return parseSingleInteger(text, 1, 50);
}

/** Quantité (places de canapé, matelas, tapis…). */
export function parseQuantity(raw: string | null | undefined): number | null {
  return parseSingleInteger(raw, 1, 1000);
}

/** Étage : « 3 », « 3e », « 2ème étage », « RDC » / « rez-de-chaussée » (0). */
export function parseFloor(raw: string | null | undefined): number | null {
  const text = clean(raw);
  if (!text) return null;
  const n = normalizeText(text);
  if (/\b(rdc|rez de chaussee)\b/.test(n)) return 0;
  return parseSingleInteger(text, -5, 80);
}

/** Ascenseur : oui / non (et formulations « avec » / « sans » / « pas d'ascenseur »). */
export function parseYesNo(raw: string | null | undefined): boolean | null {
  const text = clean(raw);
  if (!text) return null;
  const n = normalizeText(text);
  const yes = /^(oui|yes|true|1)\b/.test(n) || /\bavec\b/.test(n);
  const no = /^(non|no|false|0)\b/.test(n) || /\b(sans|pas d|aucun)\b/.test(n);
  if (yes === no) return null;
  return yes;
}

/** Niveau de salissure, uniquement si la réponse est explicite. */
export function parseSoilingLevel(raw: string | null | undefined): SoilingLevel | null {
  const text = clean(raw);
  if (!text) return null;
  const n = normalizeText(text);
  if (/\btres (sale|encrasse)\b|\btres_sale\b|\bextremement sale\b/.test(n)) return "tres_sale";
  if (/^(leger|legere|peu sale)\b|\bpeu sale\b/.test(n)) return "leger";
  if (/^(standard|normal|normale|moyen|moyennement sale)\b/.test(n)) return "standard";
  return null;
}

/**
 * Lieu des vitres d'après le type de bien (clé ou libellé de l'option Meta : « maison »,
 * « commerce_bureaux »…) ; null si absent ou ambigu.
 */
export function parseWindowPlace(raw: string | null | undefined): WindowPlace | null {
  const text = clean(raw);
  if (!text) return null;
  const n = normalizeText(text);
  const found = new Set<WindowPlace>();
  if (/\b(maison|pavillon|villa|longere)\b/.test(n)) found.add("maison");
  if (/\b(appartement|appart|studio|t[1-6])\b/.test(n)) found.add("appartement");
  if (/\b(commerce|commerces|boutique|magasin|bureau|bureaux|local|vitrine|vitrines)\b/.test(n)) found.add("commerce");
  if (/\b(copropriete|parties communes|syndic|immeuble|residence)\b/.test(n)) found.add("copropriete");
  return found.size === 1 ? [...found][0] : null;
}

/** Fréquence souhaitée (clé ou libellé : « trimestriel », « Tous les 3 mois »…) ; null si absente ou inconnue. */
export function parseWindowFrequency(raw: string | null | undefined): WindowFrequency | null {
  const text = clean(raw);
  if (!text) return null;
  const n = normalizeText(text);
  if (/\b(mensuel|mensuelle|tous les mois|chaque mois|(une|1) fois par mois)\b/.test(n)) return "mensuel";
  if (/\b(trimestriel|trimestrielle|tous les (3|trois) mois|(4|quatre) fois par an|quatre saisons)\b/.test(n)) return "trimestriel";
  if (/\b(semestriel|semestrielle|tous les (6|six) mois|(2|deux) fois par an|deux saisons)\b/.test(n)) return "semestriel";
  if (/\b(une fois|une seule fois|1 fois|ponctuel|ponctuelle|une_fois)\b|^une fois$/.test(n)) return "une_fois";
  return null;
}

/** Code postal : « 77 000 » -> « 77000 » ; sinon la valeur nettoyée. */
function cleanPostcode(raw: string | null): string | null {
  if (!raw) return null;
  const compact = raw.replace(/\s/g, "");
  return /^\d{5}$/.test(compact) ? compact : raw;
}

/** Date de création Meta (« 2026-11-09T08:49:14+0000 ») -> Date ; null si illisible. */
export function parseMetaCreatedTime(raw: string | null | undefined): Date | null {
  const text = clean(raw);
  if (!text) return null;
  if (/^\d{9,11}$/.test(text)) return new Date(Number(text) * 1000);
  const ms = Date.parse(text.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isNaN(ms) ? null : new Date(ms);
}

function isChecked(value: string | boolean): boolean {
  return value === true || value === "1" || value === "true";
}

// ---------------------------------------------------------------------------
// Correspondance
// ---------------------------------------------------------------------------

export type MapMetaLeadOptions = {
  /** Réglage `collecte.correspondanceFormulaireMeta` (clé de question Meta -> champ cible). */
  mapping: Record<string, string>;
  /** Texte EXACT de la case de consentement, nom de la société déjà substitué. */
  consentText: string;
  /** Page Meta d'origine (notification webhook). */
  pageId?: string | null;
  /** Date de réception : repli si `created_time` est illisible. */
  receivedAt: Date;
};

/** Résout le champ cible d'une question : réglage (exact puis normalisé), puis clés standard Meta. */
function buildResolver(mapping: Record<string, string>): (questionKey: string) => MetaTargetField | null {
  const exact = new Map<string, MetaTargetField>();
  const normalized = new Map<string, MetaTargetField>();
  for (const [questionKey, target] of Object.entries(mapping)) {
    const field = resolveMetaTarget(target);
    if (!field) continue; // cible inconnue : la réponse reste seulement dans `answers`
    exact.set(questionKey, field);
    const nk = normalizeKey(questionKey);
    if (nk && !normalized.has(nk)) normalized.set(nk, field);
  }
  return (questionKey) =>
    exact.get(questionKey) ?? normalized.get(normalizeKey(questionKey)) ?? STANDARD_META_KEYS[questionKey] ?? null;
}

/**
 * Lead Meta -> `IncomingLead` (source `meta_lead_ads`, `sourceRef` = identifiant Meta du lead,
 * `receivedAt` = `created_time`).
 */
export function mapMetaLeadToIncoming(lead: MetaLead, opts: MapMetaLeadOptions): IncomingLead {
  const resolve = buildResolver(opts.mapping);
  const answers: Record<string, string> = {};
  /** Première valeur non vide par champ cible (et nombre de valeurs, pour les choix multiples). */
  const byTarget = new Map<MetaTargetField, { value: string; count: number }>();

  for (const field of lead.field_data) {
    const values = field.values.map((v) => clean(v)).filter((v): v is string => v !== null);
    if (values.length === 0) continue;
    answers[field.name] = values.join(", ");
    const target = resolve(field.name);
    if (target && !byTarget.has(target)) byTarget.set(target, { value: values[0], count: values.length });
  }
  const get = (t: MetaTargetField): string | null => byTarget.get(t)?.value ?? null;
  const single = (t: MetaTargetField): string | null => {
    const entry = byTarget.get(t);
    return entry && entry.count === 1 ? entry.value : null;
  };

  // --- Champs structurés (seulement s'ils sont sans ambiguïté) ---
  const known: KnownLeadFields = {};
  const service = matchServiceKey(single("service"));
  if (service) known.service = service;
  const propertyType = get("type_de_bien");
  if (propertyType) known.propertyType = propertyType;
  const surface = parseSurfaceM2(single("surface_m2"));
  if (surface !== null) known.surfaceM2 = surface;
  const rooms = parseRooms(single("rooms"));
  if (rooms !== null) known.rooms = rooms;
  const quantity = parseQuantity(single("quantity"));
  if (quantity !== null) known.quantity = quantity;
  const soiling = parseSoilingLevel(single("soiling_level"));
  if (soiling) known.soilingLevel = soiling;
  const date = parseDesiredDate(get("date_souhaitee"));
  if (date) Object.assign(known, date);
  const floor = parseFloor(single("floor"));
  if (floor !== null) known.floor = floor;
  const elevator = parseYesNo(single("elevator"));
  if (elevator !== null) known.hasElevator = elevator;

  // --- Indications pour le moteur de prix (formulaire court) : lieu et fréquence ---
  const indications: { lieu?: WindowPlace; frequence?: WindowFrequency } = {};
  const place = parseWindowPlace(single("type_de_bien"));
  if (place) indications.lieu = place;
  const frequency = parseWindowFrequency(single("frequence"));
  if (frequency) indications.frequence = frequency;

  // --- Type de client : seulement s'il est explicite ---
  const companyName = get("company_name");
  const contactType: ContactType | null =
    parseClientType(single("client_type")) ?? (companyName ? "pro" : null) ?? contactTypeFromPropertyType(propertyType);

  // --- Dates et consentement ---
  const createdAt = parseMetaCreatedTime(lead.created_time) ?? opts.receivedAt;
  const disclaimers = lead.custom_disclaimer_responses ?? [];
  const consent =
    disclaimers.length > 0 && disclaimers.some((d) => isChecked(d.is_checked))
      ? { text: opts.consentText, channel: "meta_form" as const, at: createdAt }
      : null;

  return {
    source: "meta_lead_ads",
    sourceRef: lead.id,
    receivedAt: createdAt,
    contact: {
      type: contactType,
      firstName: get("first_name"),
      lastName: get("last_name"),
      fullName: get("full_name"),
      companyName,
      siret: get("siret")?.replace(/\s/g, "") ?? null,
      email: get("email"),
      phone: get("phone"),
      address: get("address"),
      postcode: cleanPostcode(get("postcode")),
      city: get("city"),
    },
    consent,
    answers,
    known,
    message: get("message"),
    photos: [],
    ...(Object.keys(indications).length > 0 ? { options: { indications } } : {}),
    meta: {
      pageId: opts.pageId ?? null,
      formId: lead.form_id ?? null,
      campaignId: lead.campaign_id ?? null,
      adsetId: lead.adset_id ?? null,
      adId: lead.ad_id ?? null,
    },
  };
}
