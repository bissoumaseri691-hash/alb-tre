import { z } from "zod";
import type { Contact, Lead } from "@/db/schema";
import { normalizeEmail } from "@/lib/crm";
import { normalizeKey } from "@/lib/meta/mapping";
import { PROMPT_VERSION, type ExtractionPromptInput } from "./prompt";

/**
 * Données minimales envoyées à l'IA (CLAUDE.md, principe 8 ; SPEC « Conformité »).
 *
 * L'entrée de l'extraction est construite UNIQUEMENT à partir des réponses du formulaire et du
 * message libre de la demande :
 * - les champs d'identité du contact (nom, prénom, email, téléphone, SIRET) sont exclus, qu'on les
 *   reconnaisse par leur clé, par le réglage de correspondance du formulaire Meta ou par leur
 *   valeur (égale à une coordonnée connue du contact) ;
 * - l'adresse postale déjà enregistrée sur la demande n'est pas renvoyée (inutile à l'IA : le
 *   code géocode l'adresse de la demande) ; code postal et ville restent, pour le contexte ;
 * - les emails, numéros de téléphone et IBAN restants (dans une réponse ou dans le message) sont
 *   masqués par expression régulière ;
 * - les textes sont bornés en longueur.
 * C'est cette entrée minimisée qui est journalisée dans `agent_runs.input`.
 */

export const EMAIL_MASK = "[email masqué]";
export const PHONE_MASK = "[téléphone masqué]";
export const IBAN_MASK = "[IBAN masqué]";

export const MINIMIZE_LIMITS = {
  maxAnswers: 40,
  maxKeyLength: 80,
  maxAnswerLength: 500,
  maxMessageLength: 4_000,
} as const;

const TRUNCATION_MARK = " […]";

const EMAIL_RE = /[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[^\s@<>"'(),;:]+/g;
/** IBAN (FR76 3000 6000 0112 3456 7890 189, ou tout IBAN en groupes de 4). */
const IBAN_RE = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g;
/** Numéro international : +33 6 12 34 56 78, +32 470 12 34 56… */
const INTERNATIONAL_PHONE_RE = /(?<![\w+])\+\d[\d\s.\-()]{6,18}\d(?!\d)/g;
/** Numéro français : 06 12 34 56 78, 06.12.34.56.78, 0612345678, 0033 6 12 34 56 78. */
const FRENCH_PHONE_RE = /(?<![\d+])(?:0033[\s.\-]?(?:\(0\)[\s.\-]?)?|0)[1-9](?:[\s.\-]?\d{2}){4}(?!\d)/g;
/** Longue suite de chiffres (numéro sans séparateur, SIRET, numéro de carte…). */
const LONG_DIGITS_RE = /(?<!\d)\d{9,}(?!\d)/g;

/**
 * Masque les emails, les numéros de téléphone et les IBAN d'un texte. Les dates (« 28/11/2026 »),
 * codes postaux et surfaces ne sont pas touchés.
 */
export function redactContactDetails(text: string): string {
  return text
    .replace(EMAIL_RE, EMAIL_MASK)
    .replace(IBAN_RE, IBAN_MASK)
    .replace(INTERNATIONAL_PHONE_RE, PHONE_MASK)
    .replace(FRENCH_PHONE_RE, PHONE_MASK)
    .replace(LONG_DIGITS_RE, PHONE_MASK);
}

/** Cibles d'identité du réglage `collecte.correspondanceFormulaireMeta` (et leurs synonymes). */
const IDENTITY_TARGETS = new Set([
  "full_name",
  "first_name",
  "last_name",
  "email",
  "phone",
  "siret",
  "nom_complet",
  "prenom",
  "nom",
  "e_mail",
  "courriel",
  "phone_number",
  "telephone",
]);

/** Clé de question qui désigne une identité ou une coordonnée (« nom », « full_name », « numero_de_telephone »…). */
const IDENTITY_KEY_RE =
  /(^|_)(nom|prenom|name|firstname|lastname|fullname|email|e_mail|mail|courriel|telephone|tel|phone|mobile|portable|siret|siren)(_|$)/;
/** Sauf s'il s'agit du nom d'une société (utile pour reconnaître un professionnel). */
const COMPANY_KEY_RE = /(^|_)(societe|entreprise|company|syndic|raison_sociale|organisme|commerce|enseigne)(_|$)/;

function comparable(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function digitsOf(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

function truncate(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  return { text: `${text.slice(0, max)}${TRUNCATION_MARK}`, truncated: true };
}

const AnswersSchema = z.record(z.string(), z.string());

/** Réponses brutes conservées par `ingestIncomingLead` dans `leads.raw_payload.answers`. */
export function readStoredAnswers(rawPayload: unknown): Record<string, string> {
  if (typeof rawPayload !== "object" || rawPayload === null) return {};
  const parsed = AnswersSchema.safeParse((rawPayload as { answers?: unknown }).answers);
  return parsed.success ? parsed.data : {};
}

type ContactIdentity = Pick<Contact, "firstName" | "lastName" | "email" | "emailNormalized" | "phone" | "phoneE164">;

/** Vrai si la valeur d'une réponse est une coordonnée ou le nom du contact. */
function isIdentityValue(value: string, contact: ContactIdentity): boolean {
  const email = normalizeEmail(value);
  if (email && (email === contact.emailNormalized || email === normalizeEmail(contact.email))) return true;

  const digits = digitsOf(value);
  if (digits.length >= 9 && digits.length <= 15) {
    for (const phone of [contact.phoneE164, contact.phone]) {
      const known = digitsOf(phone);
      if (known.length >= 9 && known.slice(-9) === digits.slice(-9)) return true;
    }
  }

  const text = comparable(value);
  if (text.length < 2) return false;
  const first = comparable(contact.firstName ?? "");
  const last = comparable(contact.lastName ?? "");
  const names = [first, last, `${first} ${last}`.trim(), `${last} ${first}`.trim()].filter((n) => n.length >= 2);
  return names.includes(text);
}

export type ExtractionInput = ExtractionPromptInput & {
  promptVersion: string;
  /** Nombre de réponses écartées (identité, adresse déjà connue, dépassement). */
  champsExclus: number;
  /** Vrai si un texte a été raccourci. */
  tronque: boolean;
};

export type BuildExtractionInputParams = {
  lead: Pick<Lead, "source" | "receivedAt" | "rawPayload" | "customerMessage" | "addressRaw">;
  contact: ContactIdentity;
  /** Réglage `collecte.correspondanceFormulaireMeta` : clé de question → champ cible. */
  metaMapping: Record<string, string>;
  /** Fuseau de la société (`horaires.fuseau`), pour dater la réception. */
  timezone: string;
};

/** Date locale de réception : libellé long en français et format AAAA-MM-JJ. */
export function formatReceivedDate(receivedAt: Date, timezone: string): { label: string; iso: string } {
  const label = new Intl.DateTimeFormat("fr-FR", {
    timeZone: timezone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(receivedAt);
  // en-CA rend AAAA-MM-JJ.
  const iso = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(receivedAt);
  return { label, iso };
}

/** Construit l'entrée minimisée de l'extraction (voir l'en-tête du fichier). */
export function buildExtractionInput(p: BuildExtractionInputParams): ExtractionInput {
  const identityQuestionKeys = new Set<string>();
  for (const [questionKey, target] of Object.entries(p.metaMapping)) {
    if (IDENTITY_TARGETS.has(normalizeKey(target))) {
      identityQuestionKeys.add(questionKey);
      identityQuestionKeys.add(normalizeKey(questionKey));
    }
  }
  const knownAddress = p.lead.addressRaw ? comparable(p.lead.addressRaw) : null;

  const answers: Record<string, string> = {};
  let excluded = 0;
  let truncated = false;
  // Le message libre figure souvent aussi parmi les réponses (champ « message » du formulaire
  // Meta) : il n'est envoyé qu'une fois.
  const messageText = p.lead.customerMessage?.replace(/\s+/g, " ").trim() || null;

  for (const [rawKey, rawValue] of Object.entries(readStoredAnswers(p.lead.rawPayload))) {
    const value = rawValue.replace(/\s+/g, " ").trim();
    if (!value || value === messageText) continue;
    const key = normalizeKey(rawKey);

    const identityKey =
      identityQuestionKeys.has(rawKey) ||
      identityQuestionKeys.has(key) ||
      (IDENTITY_KEY_RE.test(key) && !COMPANY_KEY_RE.test(key));
    const knownStreetAddress = knownAddress !== null && comparable(value) === knownAddress;
    if (identityKey || knownStreetAddress || isIdentityValue(value, p.contact)) {
      excluded += 1;
      continue;
    }
    if (Object.keys(answers).length >= MINIMIZE_LIMITS.maxAnswers) {
      excluded += 1;
      truncated = true;
      continue;
    }
    const cut = truncate(redactContactDetails(value), MINIMIZE_LIMITS.maxAnswerLength);
    truncated ||= cut.truncated;
    answers[rawKey.replace(/\s+/g, " ").trim().slice(0, MINIMIZE_LIMITS.maxKeyLength)] = cut.text;
  }

  let message: string | null = null;
  const rawMessage = p.lead.customerMessage?.trim();
  if (rawMessage) {
    // Masquage AVANT la coupe : une coordonnée à cheval sur la limite est masquée en entier.
    const cut = truncate(redactContactDetails(rawMessage), MINIMIZE_LIMITS.maxMessageLength);
    truncated ||= cut.truncated;
    message = cut.text;
  }

  const received = formatReceivedDate(p.lead.receivedAt, p.timezone);
  return {
    promptVersion: PROMPT_VERSION,
    source: p.lead.source,
    receivedDateLabel: received.label,
    receivedDateIso: received.iso,
    answers,
    message,
    champsExclus: excluded,
    tronque: truncated,
  };
}
