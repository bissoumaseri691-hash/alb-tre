/**
 * Masquage des données personnelles et des secrets avant tout envoi vers Sentry
 * ou toute écriture dans les journaux (console).
 *
 * Deux mécanismes complémentaires :
 * 1. `scrubText` : expressions régulières sur le texte libre (messages d'erreur, URL,
 *    fils d'Ariane) — emails, téléphones (français et E.164), adresses IP, jetons dans
 *    les URL, clés d'API connues, identifiants dans les chaînes de connexion.
 * 2. `scrubValue` : parcours récursif des objets ; une clé sensible (email, téléphone,
 *    adresse, mot de passe, jeton, corps de requête…) voit sa valeur entièrement masquée.
 *
 * Ce module est pur (aucune dépendance à Sentry ni au réseau) : il est utilisable côté
 * serveur, edge et navigateur, et testé unitairement.
 *
 * Seconde ligne de défense recommandée côté Sentry (voir docs/deploiement.md) :
 * « Data Scrubber » et « Prevent Storing of IP Addresses » activés dans le projet.
 */

export const REDACTED = {
  email: "[email masqué]",
  phone: "[téléphone masqué]",
  ip: "[ip masquée]",
  secret: "[secret masqué]",
  token: "[jeton masqué]",
  filtered: "[filtré]",
  circular: "[référence circulaire]",
  tooDeep: "[profondeur maximale]",
} as const;

/** Profondeur maximale de parcours des objets (au-delà : valeur remplacée). */
const MAX_DEPTH = 8;
/** Longueur maximale d'un tableau parcouru (le reste est tronqué). */
const MAX_ARRAY_LENGTH = 100;

type Rule = { pattern: RegExp; replace: string };

/**
 * Règles appliquées dans l'ordre : d'abord les secrets et les URL (qui peuvent contenir
 * un « @ » ou des chiffres), puis les emails, puis les numéros de téléphone et les IP.
 */
const TEXT_RULES: readonly Rule[] = [
  // Identifiants dans une URL : scheme://utilisateur:motdepasse@hôte (chaînes Postgres incluses).
  { pattern: /\b([a-z][a-z0-9+.-]{0,31}:\/\/[^\s:/@]{1,256}:)[^\s@/]{1,512}@/gi, replace: `$1${REDACTED.secret}@` },
  // En-têtes d'autorisation recopiés dans un message.
  {
    pattern: /\b(authorization["']?\s*[:=]\s*["']?)(?:(?:Basic|Bearer)\s+)?[^\s"',;]+/gi,
    replace: `$1${REDACTED.secret}`,
  },
  { pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g, replace: `Bearer ${REDACTED.secret}` },
  // Jeton de bot Telegram, dans une URL d'API ou seul.
  { pattern: /\/bot\d{5,}:[A-Za-z0-9_-]{20,}/g, replace: `/bot${REDACTED.secret}` },
  { pattern: /\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/g, replace: REDACTED.secret },
  // Clés d'API reconnaissables par leur préfixe.
  { pattern: /\bsk-ant-[A-Za-z0-9_-]{10,}/g, replace: REDACTED.secret }, // Anthropic
  { pattern: /\bsb_secret_[A-Za-z0-9_-]{10,}/g, replace: REDACTED.secret }, // Supabase (clé secrète)
  { pattern: /\bre_[A-Za-z0-9_]{20,}\b/g, replace: REDACTED.secret }, // Resend
  { pattern: /\bxkeysib-[A-Za-z0-9-]{20,}/g, replace: REDACTED.secret }, // Brevo (API)
  { pattern: /\bxsmtpsib-[A-Za-z0-9-]{20,}/g, replace: REDACTED.secret }, // Brevo (SMTP)
  { pattern: /\bsntry[su]_[A-Za-z0-9_=+/-]{10,}/g, replace: REDACTED.secret }, // Sentry (jeton d'API)
  { pattern: /\bsignkey-[a-z]+-[A-Za-z0-9]{10,}/g, replace: REDACTED.secret }, // Inngest
  { pattern: /\bEAA[A-Za-z0-9]{20,}/g, replace: REDACTED.secret }, // Meta (jeton d'accès)
  // JWT (jetons de session Supabase, etc.).
  { pattern: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, replace: REDACTED.secret },
  // Jetons signés dans les chemins publics (mini-formulaire de complément, désinscription).
  { pattern: /(\/(?:completer|desinscription)\/)[^/?#\s"'<>]+/g, replace: `$1${REDACTED.token}` },
  // Paramètres d'URL sensibles.
  {
    pattern:
      /((?:^|[?&])(?:token|jeton|access_token|refresh_token|signature|sig|key|apikey|api_key|secret|code|appsecret_proof|hub\.verify_token|hub\.challenge)=)[^&#\s"'<>]+/gi,
    replace: `$1${REDACTED.token}`,
  },
  // Emails (longueurs bornées selon la RFC 5321 : pas de retour arrière quadratique).
  {
    pattern: /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}/g,
    replace: REDACTED.email,
  },
  // Téléphones français au format international : +33 6 12 34 56 78, 0033612345678, +33 (0)6…
  {
    pattern: /(?:\+|\b00)\s?33\s?(?:\(0\)\s?)?[1-9](?:[\s.-]?\d{2}){4}\b/g,
    replace: REDACTED.phone,
  },
  // Téléphones français au format national : 06 12 34 56 78, 06.12.34.56.78, 0612345678…
  { pattern: /\b0[1-9](?:[\s.-]?\d{2}){4}\b/g, replace: REDACTED.phone },
  // Autres numéros au format E.164 (+ indicatif pays).
  { pattern: /\+[1-9]\d{7,14}\b/g, replace: REDACTED.phone },
  // Adresses IPv4.
  { pattern: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g, replace: REDACTED.ip },
];

/**
 * Longueur maximale d'un texte masqué : au-delà, il est tronqué (un message d'erreur
 * utile n'est jamais aussi long ; cela borne aussi le temps de masquage).
 */
export const MAX_SCRUB_LENGTH = 20_000;
const TRUNCATION_MARK = " …[tronqué]";

/** Masque emails, téléphones, IP, jetons et secrets dans un texte libre. */
export function scrubText(text: string): string {
  let out = text.length > MAX_SCRUB_LENGTH ? text.slice(0, MAX_SCRUB_LENGTH) + TRUNCATION_MARK : text;
  for (const rule of TEXT_RULES) {
    // `replace` avec une regex globale repart toujours de l'index 0 : pas d'état partagé.
    out = out.replace(rule.pattern, rule.replace);
  }
  return out;
}

/** Clé normalisée : minuscules, sans séparateurs (`phone_e164` -> `phonee164`). */
function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Clés dont la valeur est un secret (masquée entièrement). */
const SECRET_KEY_PARTS = [
  "password",
  "passwd",
  "motdepasse",
  "secret",
  "token",
  "jeton",
  "apikey",
  "authorization",
  "cookie",
  "signature",
  "privatekey",
  "pepper",
  "dsn",
];

/** Clés dont la valeur est une donnée personnelle ou un contenu client (masquée entièrement). */
const PERSONAL_KEY_PARTS = ["email", "phone", "telephone", "mobile", "address", "adresse", "iban"];

/** Clés exactes (normalisées) considérées comme personnelles ou contenu client. */
const PERSONAL_EXACT_KEYS = new Set([
  "tel",
  "firstname",
  "lastname",
  "fullname",
  "prenom",
  "nom",
  "street",
  "rue",
  "lat",
  "lng",
  "lon",
  "latitude",
  "longitude",
  "bic",
  "ip",
  "ipaddress",
  "customermessage",
  "messageclient",
  "rawpayload",
  "payload",
  "body",
  "rawbody",
  "formdata",
  "fielddata",
  "usercontent",
  "content",
  "texte",
  "text",
  "html",
]);

type KeyVerdict = "secret" | "personal" | null;

/** Indique si une clé d'objet désigne un secret ou une donnée personnelle. */
export function classifyKey(key: string): KeyVerdict {
  const k = normalizeKey(key);
  if (k.length === 0) return null;
  // Compteurs de jetons IA (`inputTokens`, `maxTokens`) : des nombres, pas des secrets.
  const isTokenCount = k.endsWith("tokens");
  if (!isTokenCount && SECRET_KEY_PARTS.some((part) => k.includes(part))) return "secret";
  if (PERSONAL_KEY_PARTS.some((part) => k.includes(part))) return "personal";
  if (PERSONAL_EXACT_KEYS.has(k)) return "personal";
  return null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

function redactionFor(verdict: Exclude<KeyVerdict, null>): string {
  return verdict === "secret" ? REDACTED.secret : REDACTED.filtered;
}

function scrubInner(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === "string") return scrubText(value);
  if (value === null || value === undefined) return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return value;
  if (typeof value === "function" || typeof value === "symbol") return undefined;
  if (value instanceof Date) return value;
  if (depth >= MAX_DEPTH) return REDACTED.tooDeep;

  const obj = value as object;
  if (seen.has(obj)) return REDACTED.circular;
  seen.add(obj);
  try {
    if (value instanceof Error) {
      const out: Record<string, unknown> = {
        name: value.name,
        message: scrubText(value.message),
      };
      if (value.stack) out.stack = scrubText(value.stack);
      const digest = (value as { digest?: unknown }).digest;
      if (typeof digest === "string") out.digest = digest;
      if (value.cause !== undefined) out.cause = scrubInner(value.cause, depth + 1, seen);
      return out;
    }
    if (Array.isArray(value)) {
      return value.slice(0, MAX_ARRAY_LENGTH).map((item) => scrubInner(item, depth + 1, seen));
    }
    if (value instanceof Map) {
      return scrubInner(Object.fromEntries(value), depth, seen);
    }
    if (value instanceof Set) {
      return scrubInner(Array.from(value), depth, seen);
    }
    if (value instanceof URL) {
      return scrubText(value.toString());
    }
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const verdict = classifyKey(key);
      // Un booléen ou une valeur vide ne révèle rien : on la garde (ex. `emailRecapActif: true`).
      if (verdict && child !== null && child !== undefined && typeof child !== "boolean") {
        out[key] = redactionFor(verdict);
      } else {
        out[key] = scrubInner(child, depth + 1, seen);
      }
    }
    return out;
  } finally {
    seen.delete(obj);
  }
}

/**
 * Copie profonde masquée d'une valeur quelconque (contexte d'erreur, données de fil
 * d'Ariane…). Ne modifie jamais l'entrée.
 */
export function scrubValue<T>(value: T): unknown {
  return scrubInner(value, 0, new WeakSet());
}

/** Variante typée pour les dictionnaires (contexte, `extra`, `data`). */
export function scrubRecord(record: Record<string, unknown>): Record<string, unknown> {
  const out = scrubValue(record);
  return isPlainObject(out) ? out : {};
}

// ---------------------------------------------------------------------------
// Événements Sentry (types structurels : ce module ne dépend pas du SDK)
// ---------------------------------------------------------------------------

export type ScrubbableBreadcrumb = {
  message?: string;
  data?: Record<string, unknown>;
};

type ScrubbableFrame = { vars?: Record<string, unknown> };

export type ScrubbableEvent = {
  message?: string;
  transaction?: string;
  logentry?: { message?: string; params?: unknown[] };
  exception?: {
    values?: Array<{ value?: string; stacktrace?: { frames?: ScrubbableFrame[] } }>;
  };
  breadcrumbs?: ScrubbableBreadcrumb[];
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  request?: {
    url?: string;
    query_string?: unknown;
    data?: unknown;
    cookies?: unknown;
    headers?: Record<string, string>;
  };
  user?: Record<string, unknown>;
};

/** En-têtes HTTP conservés (valeurs masquées) ; tous les autres sont supprimés. */
const ALLOWED_HEADERS = new Set([
  "user-agent",
  "content-type",
  "content-length",
  "accept",
  "accept-language",
  "referer",
  "host",
  "x-vercel-id",
]);

function scrubHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (ALLOWED_HEADERS.has(name.toLowerCase()) && typeof value === "string") {
      out[name] = scrubText(value);
    }
  }
  return out;
}

/** Masque un fil d'Ariane (message + données). Modifie l'objet en place et le renvoie. */
export function scrubBreadcrumb<B extends ScrubbableBreadcrumb>(breadcrumb: B): B {
  const b: ScrubbableBreadcrumb = breadcrumb;
  if (typeof b.message === "string") b.message = scrubText(b.message);
  if (b.data) b.data = scrubRecord(b.data);
  return breadcrumb;
}

/**
 * Masque un événement d'erreur Sentry : message, exceptions, fils d'Ariane, `extra`,
 * contextes, étiquettes, requête (corps et cookies supprimés, en-têtes filtrés) et
 * utilisateur (seul l'identifiant interne est conservé).
 * Modifie l'événement en place (pratique recommandée par Sentry) et le renvoie.
 */
export function scrubEvent<E extends ScrubbableEvent>(event: E): E {
  // Vue élargie pour pouvoir réécrire les champs d'un type générique.
  const e: ScrubbableEvent = event;

  if (typeof e.message === "string") e.message = scrubText(e.message);
  if (typeof e.transaction === "string") e.transaction = scrubText(e.transaction);
  if (e.logentry) {
    if (typeof e.logentry.message === "string") e.logentry.message = scrubText(e.logentry.message);
    if (Array.isArray(e.logentry.params)) e.logentry.params = e.logentry.params.map((p) => scrubValue(p));
  }
  for (const ex of e.exception?.values ?? []) {
    if (typeof ex.value === "string") ex.value = scrubText(ex.value);
    for (const frame of ex.stacktrace?.frames ?? []) {
      if (frame.vars) frame.vars = scrubRecord(frame.vars);
    }
  }
  if (Array.isArray(e.breadcrumbs)) e.breadcrumbs = e.breadcrumbs.map((b) => scrubBreadcrumb(b));
  if (e.extra) e.extra = scrubRecord(e.extra);
  if (e.contexts) e.contexts = scrubRecord(e.contexts);
  if (e.tags) e.tags = scrubRecord(e.tags);

  if (e.request) {
    const r = e.request;
    if (typeof r.url === "string") r.url = scrubText(r.url);
    if (typeof r.query_string === "string") r.query_string = scrubText(r.query_string);
    else if (r.query_string !== undefined) r.query_string = scrubValue(r.query_string);
    // Jamais de corps de requête ni de cookies dans Sentry.
    if (r.data !== undefined) r.data = REDACTED.filtered;
    delete r.cookies;
    if (r.headers) r.headers = scrubHeaders(r.headers);
  }

  if (e.user) {
    const id = e.user.id;
    e.user = typeof id === "string" || typeof id === "number" ? { id } : {};
  }
  return event;
}

export type ScrubbableLog = {
  message: unknown;
  attributes?: Record<string, unknown>;
};

/** Masque un journal structuré envoyé à Sentry (`Sentry.logger.*`). Modifie en place. */
export function scrubLog<L extends ScrubbableLog>(log: L): L {
  const l: ScrubbableLog = log;
  l.message = scrubText(String(l.message));
  if (l.attributes) l.attributes = scrubRecord(l.attributes);
  return log;
}
