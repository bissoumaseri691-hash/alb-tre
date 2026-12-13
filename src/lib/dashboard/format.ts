/**
 * Mise en forme pour l'interface (tableau de bord).
 *
 * Fonctions PURES, sans dépendance serveur : utilisables dans un composant serveur comme
 * dans un composant client.
 *
 * - Dates et heures : toujours en français et dans le fuseau Europe/Paris, quel que soit le
 *   fuseau du serveur ou du navigateur.
 * - Nombres : écrits « à la main » (pas de `Intl.NumberFormat`) pour obtenir exactement la
 *   même chaîne côté serveur et côté navigateur (sinon : erreurs d'hydratation). Séparateur
 *   de milliers = espace fine insécable (U+202F), virgule décimale, espace insécable (U+00A0)
 *   avant l'unité (€, %, km…).
 * - Valeur absente ou invalide : tiret cadratin (`EMPTY_VALUE`), jamais « NaN » ni « null ».
 *
 * Rappels (CLAUDE.md) : montants en centimes entiers, coûts IA en micro-euros entiers.
 */
import {
  SERVICES,
  type ActorType,
  type AgentRunStatus,
  type ApprovalStatus,
  type ApprovalType,
  type ContactType,
  type JobStatus,
  type LeadSource,
  type MessageChannel,
  type MessageDirection,
  type MessageStatus,
  type QuoteStatus,
  type Segment,
  type ServiceKey,
  type UserRole,
} from "@/lib/domain";

/** Fuseau d'affichage de toute l'interface. */
export const DISPLAY_TIME_ZONE = "Europe/Paris";

/** Affiché à la place d'une valeur absente ou invalide. */
export const EMPTY_VALUE = "—";

/** Espace fine insécable : séparateur de milliers. */
const NNBSP = " ";
/** Espace insécable : entre un nombre et son unité. */
const NBSP = " ";

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

/** Tout ce que les pages peuvent passer : `Date`, chaîne ISO (avec ou sans heure) ou millisecondes. */
export type DateInput = Date | string | number | null | undefined;

const MONTHS_SHORT = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."] as const;
const MONTHS_LONG = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
] as const;
const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"] as const;

/** Date seule (colonne `date` : `leads.desired_date`, `ad_snapshots.date`). */
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

type ParisParts = { year: number; month: number; day: number; hour: number; minute: number; weekday: number };

/**
 * Seul usage de `Intl` : obtenir les composantes NUMÉRIQUES de l'instant à Paris (heure d'été
 * comprise). Des chiffres seuls : identiques dans Node et dans tous les navigateurs.
 */
const PARIS_PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: DISPLAY_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function isValidDate(date: Date): boolean {
  return !Number.isNaN(date.getTime());
}

/**
 * Convertit une entrée en `Date`, ou `null` si elle est absente ou invalide.
 * Une date seule « AAAA-MM-JJ » désigne un JOUR du calendrier : elle est ancrée à midi UTC,
 * donc jamais décalée d'un jour par le fuseau.
 */
export function toDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) return isValidDate(value) ? value : null;
  if (typeof value === "number") {
    const fromMs = new Date(value);
    return isValidDate(fromMs) ? fromMs : null;
  }
  if (typeof value !== "string") return null;
  const dateOnly = DATE_ONLY_RE.exec(value.trim());
  if (dateOnly) {
    const [year, month, day] = [Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3])];
    const anchored = new Date(Date.UTC(year, month - 1, day, 12));
    // Refuse « 2026-02-31 » (que Date transformerait en 3 mars).
    const same = anchored.getUTCFullYear() === year && anchored.getUTCMonth() === month - 1 && anchored.getUTCDate() === day;
    return same ? anchored : null;
  }
  const parsed = new Date(value);
  return isValidDate(parsed) ? parsed : null;
}

function parisParts(date: Date): ParisParts {
  const parts: Record<string, number> = {};
  for (const part of PARIS_PARTS.formatToParts(date)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  const { year, month, day, hour, minute } = parts;
  return { year, month, day, hour, minute, weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay() };
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Numéro du jour (jours écoulés depuis 1970) du calendrier de Paris : sert aux écarts en jours. */
function parisDayNumber(date: Date): number {
  const p = parisParts(date);
  return Math.round(Date.UTC(p.year, p.month - 1, p.day) / 86_400_000);
}

export type DateStyle = "short" | "medium" | "long";

/**
 * Date à Paris.
 * - `medium` (défaut) : « 9 nov. 2026 »
 * - `short` : « 09/11/2026 »
 * - `long` : « lundi 9 novembre 2026 »
 */
export function formatDate(value: DateInput, style: DateStyle = "medium"): string {
  const date = toDate(value);
  if (!date) return EMPTY_VALUE;
  const p = parisParts(date);
  const dayLabel = p.day === 1 && style !== "short" ? "1er" : String(p.day);
  switch (style) {
    case "short":
      return `${pad2(p.day)}/${pad2(p.month)}/${p.year}`;
    case "long":
      return `${WEEKDAYS[p.weekday]} ${dayLabel} ${MONTHS_LONG[p.month - 1]} ${p.year}`;
    default:
      return `${dayLabel} ${MONTHS_SHORT[p.month - 1]} ${p.year}`;
  }
}

/** Heure à Paris : « 14:05 ». */
export function formatTime(value: DateInput): string {
  const date = toDate(value);
  if (!date) return EMPTY_VALUE;
  const p = parisParts(date);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
}

/**
 * Date et heure à Paris.
 * - `medium` (défaut) : « 9 nov. 2026 à 14:05 »
 * - `short` : « 09/11/2026 14:05 »
 * - `long` : « lundi 9 novembre 2026 à 14:05 »
 */
export function formatDateTime(value: DateInput, style: DateStyle = "medium"): string {
  const date = toDate(value);
  if (!date) return EMPTY_VALUE;
  const separator = style === "short" ? " " : " à ";
  return `${formatDate(date, style)}${separator}${formatTime(date)}`;
}

/** Valeur de l'attribut `dateTime` d'une balise `<time>` (ISO 8601, UTC), ou `undefined`. */
export function toIsoString(value: DateInput): string | undefined {
  return toDate(value)?.toISOString();
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** Au-delà, on affiche la date plutôt qu'un nombre de jours. */
const RELATIVE_MAX_DAYS = 30;

/**
 * Temps relatif court : « à l'instant », « il y a 5 min », « il y a 3 h », « hier »,
 * « il y a 4 j », puis « le 9 nov. 2026 » au-delà de 30 jours. Symétrique dans le futur :
 * « dans 5 min », « dans 3 h », « demain », « dans 4 j ».
 *
 * Minutes et heures : temps écoulé. Jours : jours du CALENDRIER de Paris (« hier » = la veille,
 * même s'il s'est écoulé 25 ou 40 heures).
 * `now` est un paramètre (horloge injectée) : le passer explicitement dans un composant client
 * rendu aussi côté serveur, sinon le texte peut différer à l'hydratation.
 */
export function formatRelativeTime(value: DateInput, now: Date = new Date()): string {
  const date = toDate(value);
  if (!date || !isValidDate(now)) return EMPTY_VALUE;
  const diffMs = now.getTime() - date.getTime();
  const past = diffMs >= 0;
  const abs = Math.abs(diffMs);
  const phrase = (amount: string) => (past ? `il y a ${amount}` : `dans ${amount}`);

  if (abs < 45_000) return "à l'instant";
  if (abs < HOUR_MS) return phrase(`${Math.max(1, Math.floor(abs / MINUTE_MS))}${NBSP}min`);
  if (abs < DAY_MS) return phrase(`${Math.floor(abs / HOUR_MS)}${NBSP}h`);

  const days = Math.abs(parisDayNumber(now) - parisDayNumber(date));
  if (days <= 1) return past ? "hier" : "demain";
  if (days <= RELATIVE_MAX_DAYS) return phrase(`${days}${NBSP}j`);
  return `le ${formatDate(date)}`;
}

// ---------------------------------------------------------------------------
// Nombres
// ---------------------------------------------------------------------------

type NumberInput = number | null | undefined;

function isUsableNumber(value: NumberInput): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, NNBSP);
}

/** Assemble signe, partie entière groupée et décimales (déjà arrondies). */
function composeNumber(negative: boolean, integerDigits: string, fractionDigits: string): string {
  const isZero = /^0*$/.test(integerDigits) && /^0*$/.test(fractionDigits);
  const sign = negative && !isZero ? "-" : "";
  return `${sign}${groupThousands(integerDigits)}${fractionDigits ? `,${fractionDigits}` : ""}`;
}

export type NumberFormatOptions = {
  /** Nombre de décimales (0 à 6). Défaut : 0. */
  digits?: number;
  /** Retire les zéros de fin : « 12,50 » → « 12,5 », « 12,00 » → « 12 ». Défaut : false. */
  trimZeros?: boolean;
};

/** Nombre en notation française : « 1 234,5 ». */
export function formatNumber(value: NumberInput, options: NumberFormatOptions = {}): string {
  if (!isUsableNumber(value)) return EMPTY_VALUE;
  const digits = Math.min(6, Math.max(0, Math.trunc(options.digits ?? 0)));
  const [integerDigits, rawFraction = ""] = Math.abs(value).toFixed(digits).split(".");
  const fraction = options.trimZeros ? rawFraction.replace(/0+$/, "") : rawFraction;
  return composeNumber(value < 0, integerDigits, fraction);
}

/** Proportion (0,456) en pourcentage : « 46 % » ; `digits: 1` → « 45,6 % ». */
export function formatPercent(ratio: NumberInput, digits = 0): string {
  if (!isUsableNumber(ratio)) return EMPTY_VALUE;
  return `${formatNumber(ratio * 100, { digits })}${NBSP}%`;
}

export type EuroFormatOptions = {
  /** Masque les centimes quand le montant est rond : « 180 € » au lieu de « 180,00 € ». */
  hideZeroCents?: boolean;
};

/**
 * Montant en euros à partir de CENTIMES entiers : 18000 → « 180,00 € ».
 * Calcul en entiers uniquement (jamais de flottant pour de l'argent).
 */
export function formatEuros(cents: NumberInput, options: EuroFormatOptions = {}): string {
  if (!isUsableNumber(cents)) return EMPTY_VALUE;
  const rounded = Math.round(cents);
  const abs = Math.abs(rounded);
  const euros = Math.trunc(abs / 100);
  const remainder = abs % 100;
  const fraction = options.hideZeroCents && remainder === 0 ? "" : pad2(remainder);
  return `${composeNumber(rounded < 0, String(euros), fraction)}${NBSP}€`;
}

/**
 * Coût IA à partir de MICRO-EUROS entiers (1 € = 1 000 000).
 * - à partir de 1 € : deux décimales (« 12,35 € ») ;
 * - en dessous : jusqu'à quatre décimales, zéros de fin retirés au-delà de la deuxième
 *   (« 0,0153 € », « 0,05 € ») ;
 * - coût non nul mais inférieur à 0,0001 € : « < 0,0001 € ».
 */
export function formatAiCost(microEur: NumberInput): string {
  if (!isUsableNumber(microEur)) return EMPTY_VALUE;
  const rounded = Math.round(microEur);
  const abs = Math.abs(rounded);
  const negative = rounded < 0;
  if (abs === 0) return `0,00${NBSP}€`;
  if (abs >= 1_000_000) {
    // Arrondi au centime (10 000 micro-euros), en entiers.
    const cents = Math.round(abs / 10_000);
    return `${composeNumber(negative, String(Math.trunc(cents / 100)), pad2(cents % 100))}${NBSP}€`;
  }
  // Arrondi au dix-millième d'euro (100 micro-euros), en entiers.
  const tenThousandths = Math.round(abs / 100);
  if (tenThousandths === 0) return `<${NBSP}0,0001${NBSP}€`;
  const integer = Math.trunc(tenThousandths / 10_000);
  const fraction = String(tenThousandths % 10_000)
    .padStart(4, "0")
    .replace(/0{1,2}$/, "");
  return `${composeNumber(negative, String(integer), fraction)}${NBSP}€`;
}

/**
 * Distance en kilomètres : « 12,4 km », « 3 km », « 120 km » (une décimale au plus en dessous
 * de 100 km, aucune au-delà).
 */
export function formatDistanceKm(km: NumberInput): string {
  if (!isUsableNumber(km) || km < 0) return EMPTY_VALUE;
  const digits = km < 100 ? 1 : 0;
  return `${formatNumber(km, { digits, trimZeros: true })}${NBSP}km`;
}

/** Surface : « 45 m² », « 45,5 m² ». */
export function formatSurfaceM2(m2: NumberInput): string {
  if (!isUsableNumber(m2) || m2 < 0) return EMPTY_VALUE;
  return `${formatNumber(m2, { digits: 2, trimZeros: true })}${NBSP}m²`;
}

// ---------------------------------------------------------------------------
// Durées
// ---------------------------------------------------------------------------

/**
 * Durée d'exécution à partir de MILLISECONDES (journal des agents) :
 * « 850 ms », « 2,4 s », « 42 s », « 3 min 05 s », « 1 h 05 min ».
 */
export function formatDuration(ms: NumberInput): string {
  if (!isUsableNumber(ms) || ms < 0) return EMPTY_VALUE;
  if (ms < 1_000) return `${Math.round(ms)}${NBSP}ms`;
  if (ms < 10_000) return `${formatNumber(ms / 1_000, { digits: 1, trimZeros: true })}${NBSP}s`;
  const totalSeconds = Math.round(ms / 1_000);
  if (totalSeconds < 60) return `${totalSeconds}${NBSP}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}${NBSP}min${NBSP}${pad2(totalSeconds % 60)}${NBSP}s`;
  return `${Math.floor(totalMinutes / 60)}${NBSP}h${NBSP}${pad2(totalMinutes % 60)}${NBSP}min`;
}

/**
 * Durée de travail à partir de MINUTES (temps estimé d'un devis, durée d'une intervention) :
 * « 45 min », « 2 h », « 1 h 30 ».
 */
export function formatMinutes(minutes: NumberInput): string {
  if (!isUsableNumber(minutes) || minutes < 0) return EMPTY_VALUE;
  const total = Math.round(minutes);
  if (total < 60) return `${total}${NBSP}min`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return rest === 0 ? `${hours}${NBSP}h` : `${hours}${NBSP}h${NBSP}${pad2(rest)}`;
}

// ---------------------------------------------------------------------------
// Personnes
// ---------------------------------------------------------------------------

function clean(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function firstLetter(word: string): string {
  const letter = Array.from(word.replace(/^[^\p{L}\p{N}]+/u, ""))[0] ?? "";
  return letter.toLocaleUpperCase("fr-FR");
}

/**
 * Initiales (deux caractères au plus) pour une pastille : « Camille Martin » → « CM »,
 * « jean-pierre » → « J », « c.martin@exemple.fr » → « CM ». Rien d'exploitable → « ? ».
 */
export function initials(name: string | null | undefined): string {
  const text = clean(name);
  const base = text.includes("@") ? text.split("@")[0].replace(/[._+-]+/g, " ") : text;
  const words = base.split(" ").filter((word) => firstLetter(word) !== "");
  if (words.length === 0) return "?";
  if (words.length === 1) return firstLetter(words[0]);
  return `${firstLetter(words[0])}${firstLetter(words[words.length - 1])}`;
}

export type PersonLike = {
  firstName?: string | null;
  lastName?: string | null;
  /** Nom complet quand prénom et nom ne sont pas séparés (ex. `users.full_name`). */
  fullName?: string | null;
  companyName?: string | null;
  email?: string | null;
};

/**
 * Nom d'affichage court « Prénom N. » (données minimales à l'écran : le nom de famille n'est
 * jamais affiché en entier quand le prénom est connu).
 *
 * Ordre : prénom + initiale du nom → prénom seul → nom seul → nom complet découpé
 * (« Camille Martin » → « Camille M. ») → société → email → `fallback`.
 */
export function displayName(person: PersonLike | null | undefined, fallback = "Sans nom"): string {
  if (!person) return fallback;
  const firstName = clean(person.firstName);
  const lastName = clean(person.lastName);
  if (firstName && lastName) return `${firstName} ${firstLetter(lastName)}.`;
  if (firstName) return firstName;
  if (lastName) return lastName;

  const words = clean(person.fullName).split(" ").filter(Boolean);
  if (words.length === 1) return words[0];
  if (words.length > 1) {
    const initial = firstLetter(words[words.length - 1]);
    return initial ? `${words[0]} ${initial}.` : words[0];
  }
  return clean(person.companyName) || clean(person.email) || fallback;
}

/**
 * Téléphone lisible : « +33612345678 » → « 06 12 34 56 78 ». Tout autre format (étranger,
 * saisie libre) est rendu tel quel, nettoyé. Absent → tiret.
 */
export function formatPhone(phone: string | null | undefined): string {
  const text = clean(phone);
  if (!text) return EMPTY_VALUE;
  const compact = text.replace(/[\s.-]/g, "");
  const national = /^\+33[1-9]\d{8}$/.test(compact) ? `0${compact.slice(3)}` : /^0[1-9]\d{8}$/.test(compact) ? compact : null;
  return national ? (national.match(/\d{2}/g) ?? []).join(" ") : text;
}

/** Lien `tel:` (chiffres et « + » uniquement), ou `null` s'il n'y a pas de numéro. */
export function telHref(phone: string | null | undefined): string | null {
  const digits = clean(phone).replace(/[^\d+]/g, "");
  return /\d/.test(digits) ? `tel:${digits}` : null;
}

// ---------------------------------------------------------------------------
// Libellés
// ---------------------------------------------------------------------------

/** Cherche un libellé ; valeur absente → `fallback`, valeur inconnue → la valeur brute. */
function lookup<K extends string>(labels: Record<K, string>, key: string | null | undefined, fallback: string): string {
  const value = clean(key);
  if (!value) return fallback;
  return Object.hasOwn(labels, value) ? labels[value as K] : value;
}

/**
 * Libellé d'un service du catalogue (`SERVICES`). Clé absente → `fallback` ; clé inconnue du
 * catalogue (ancien service, saisie libre) → la clé telle quelle.
 * Test d'appartenance strict (`Object.hasOwn`) : « toString » ou « constructor » ne sont pas
 * des services, même s'ils existent sur le prototype de l'objet.
 */
export function serviceLabel(key: string | null | undefined, fallback = "Prestation à préciser"): string {
  const value = clean(key);
  if (!value) return fallback;
  return Object.hasOwn(SERVICES, value) ? SERVICES[value as ServiceKey].label : value;
}

export const LEAD_SOURCE_LABELS: Record<LeadSource, string> = {
  meta_lead_ads: "Publicité Meta",
  site: "Site web",
  veille_bodacc: "Veille BODACC",
  veille_boamp: "Veille BOAMP",
  veille_rnic: "Veille copropriétés",
  veille_sirene: "Veille commerces du secteur",
  copro: "Copropriétés",
  partenaire: "Partenaire",
  autre: "Autre",
  direct: "Contact direct",
};

export const SEGMENT_LABELS: Record<Segment, string> = {
  particulier: "Particulier",
  fin_de_chantier: "Fin de chantier",
  copropriete: "Copropriété",
  bureaux_commerces: "Bureaux et commerces",
};

export const CONTACT_TYPE_LABELS: Record<ContactType, string> = {
  particulier: "Particulier",
  pro: "Professionnel",
};

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  proprietaire: "Propriétaire",
  employe: "Employé",
};

export const APPROVAL_TYPE_LABELS: Record<ApprovalType, string> = {
  devis: "Devis",
  pub: "Publicité",
  budget: "Budget publicitaire",
  email_prospection: "Email de prospection",
  reponse_avis: "Réponse à un avis",
  message: "Message",
};

export const APPROVAL_STATUS_LABELS: Record<ApprovalStatus, string> = {
  en_attente: "En attente",
  valide: "Validé",
  modifie: "Validé après modification",
  refuse: "Refusé",
  annule: "Annulé",
};

export const MESSAGE_CHANNEL_LABELS: Record<MessageChannel, string> = {
  email: "Email",
  sms: "SMS",
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  messenger: "Messenger",
};

export const MESSAGE_DIRECTION_LABELS: Record<MessageDirection, string> = {
  entrant: "Reçu",
  sortant: "Envoyé",
};

export const MESSAGE_STATUS_LABELS: Record<MessageStatus, string> = {
  simule: "Simulé (non envoyé)",
  en_attente_validation: "En attente de validation",
  en_file: "Envoi en cours",
  envoye: "Envoyé",
  echec: "Échec de l'envoi",
  bloque: "Bloqué",
  recu: "Reçu",
};

export const AGENT_RUN_STATUS_LABELS: Record<AgentRunStatus, string> = {
  ok: "Réussi",
  erreur: "Erreur",
  sortie_invalide: "Sortie invalide",
  bloque: "Bloqué",
};

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  brouillon: "Brouillon",
  a_valider: "À valider",
  valide: "Validé",
  refuse: "Refusé",
  envoye: "Envoyé",
  accepte: "Accepté",
  perdu: "Perdu",
};

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  planifie: "Planifiée",
  en_cours: "En cours",
  termine: "Terminée",
  annule: "Annulée",
};

export const ACTOR_TYPE_LABELS: Record<ActorType, string> = {
  agent: "Agent",
  humain: "Équipe",
  systeme: "Système",
};

export function leadSourceLabel(source: string | null | undefined, fallback = "Source inconnue"): string {
  return lookup(LEAD_SOURCE_LABELS, source, fallback);
}

export function segmentLabel(segment: string | null | undefined, fallback = "Segment à préciser"): string {
  return lookup(SEGMENT_LABELS, segment, fallback);
}

export function approvalTypeLabel(type: string | null | undefined, fallback = "Validation"): string {
  return lookup(APPROVAL_TYPE_LABELS, type, fallback);
}

export function messageChannelLabel(channel: string | null | undefined, fallback = "Canal inconnu"): string {
  return lookup(MESSAGE_CHANNEL_LABELS, channel, fallback);
}

export function userRoleLabel(role: string | null | undefined, fallback = "Rôle inconnu"): string {
  return lookup(USER_ROLE_LABELS, role, fallback);
}
