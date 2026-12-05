/**
 * Champs des formulaires publics : lecture des valeurs saisies (toujours des chaînes) et
 * validation Zod avec des messages en français, prêts à être affichés sous le champ.
 *
 * Les nombres et les dates sont lus avec les mêmes fonctions que les réponses des formulaires
 * Meta (`lib/meta/mapping`) : « 45,5 m² », « 1 200 », « 3e étage », « RDC », « 20/12/2026 ».
 */
import { z } from "zod";
import { normalizeEmail, normalizePhone } from "@/lib/crm/normalize";
import { CONTACT_TYPES, SOILING_LEVELS, WINDOW_COUNT_MAX, type ContactType, type SoilingLevel } from "@/lib/domain";
import { parseDesiredDate, parseFloor, parseQuantity, parseSurfaceM2 } from "@/lib/meta/mapping";
import {
  DATE_FLEX_LABELS,
  NO_VALUE,
  OTHER_SERVICE,
  YES_VALUE,
  isCatalogService,
  type DateFlexChoice,
  type ServiceChoice,
} from "./shared";

/** Messages affichés sous les champs. Jamais de prix, de délai ni de disponibilité. */
export const FIELD_MESSAGES = {
  invalidValue: "Valeur invalide.",
  clientType: "Indiquez si vous êtes un particulier ou un professionnel.",
  firstNameMissing: "Indiquez votre prénom.",
  firstNameTooLong: "Prénom trop long (100 caractères au maximum).",
  lastNameMissing: "Indiquez votre nom.",
  lastNameTooLong: "Nom trop long (100 caractères au maximum).",
  companyMissing: "Indiquez le nom de votre société.",
  companyTooLong: "Nom de société trop long (200 caractères au maximum).",
  emailInvalid: "Adresse email invalide (exemple : prenom.nom@exemple.fr).",
  phoneInvalid: "Numéro de téléphone invalide (exemple : 06 12 34 56 78).",
  contactMissing: "Indiquez au moins un email ou un numéro de téléphone pour que nous puissions vous répondre.",
  addressTooLong: "Adresse trop longue (300 caractères au maximum).",
  postcodeMissing: "Indiquez le code postal du lieu à nettoyer.",
  postcodeInvalid: "Code postal invalide : 5 chiffres attendus (exemple : 77000).",
  cityTooLong: "Nom de ville trop long (100 caractères au maximum).",
  serviceMissing: "Choisissez une prestation (ou « Autre / je ne sais pas »).",
  serviceInvalid: "Choisissez une prestation dans la liste.",
  surfaceMissing: "Indiquez la surface à nettoyer, en m².",
  surfaceInvalid: "Surface invalide : indiquez un nombre de m² (exemple : 45).",
  quantityMissing: "Indiquez la quantité (nombre de canapés, de matelas, de tapis…).",
  quantityInvalid: "Quantité invalide : indiquez un nombre entier (exemple : 2).",
  soilingMissing: "Choisissez le niveau de salissure qui correspond le mieux.",
  soilingInvalid: "Choisissez un niveau de salissure dans la liste.",
  dateMissing: "Indiquez une date, ou choisissez l'une des options « sans date précise ».",
  dateInvalid: "Date invalide (format attendu : JJ/MM/AAAA).",
  datePast: "La date souhaitée est déjà passée.",
  dateTooFar: "La date souhaitée est trop lointaine.",
  dateFlexInvalid: "Choisissez une option dans la liste.",
  floorMissing: "Indiquez l'étage (0 pour le rez-de-chaussée).",
  floorInvalid: "Étage invalide : indiquez un nombre (0 pour le rez-de-chaussée).",
  elevatorMissing: "Indiquez s'il y a un ascenseur.",
  elevatorInvalid: "Indiquez « Oui » ou « Non ».",
  messageTooLong: "Message trop long (2 000 caractères au maximum).",
  choiceInvalid: "Choisissez une option dans la liste.",
  countInvalid: "Indiquez un nombre entier entre 0 et 500 (une estimation suffit).",
  timingDateMissing: "Indiquez la date souhaitée, ou choisissez un autre délai.",
  consent: "Cochez cette case pour que nous puissions vous recontacter au sujet de votre demande.",
} as const;

// ---------------------------------------------------------------------------
// Lecture d'une valeur
// ---------------------------------------------------------------------------

/** Valeur refusée, avec le message à afficher. */
export class FieldIssue {
  constructor(readonly message: string) {}
}

export function fail(message: string): FieldIssue {
  return new FieldIssue(message);
}

/** Lit une valeur non vide (espaces de début et de fin déjà retirés). */
export type FieldParser<T> = (text: string) => T | FieldIssue;

/** Longueur maximale d'une saisie courte (nombre, date, choix) avant toute analyse. */
const SHORT_INPUT_MAX = 60;

function short(text: string): string | null {
  return text.length <= SHORT_INPUT_MAX ? text : null;
}

/** Texte sur une ligne : espaces superflus retirés, longueur bornée. */
export function parseLine(max: number, tooLong: string): FieldParser<string> {
  return (text) => {
    const clean = text.replace(/\s+/g, " ").trim();
    return clean.length > max ? fail(tooLong) : clean;
  };
}

/** Texte libre sur plusieurs lignes (message du client) : sauts de ligne conservés. */
export function parseBlock(max: number, tooLong: string): FieldParser<string> {
  return (text) => {
    const clean = text.replace(/\r\n?/g, "\n").trim();
    return clean.length > max ? fail(tooLong) : clean;
  };
}

export const parseClientType: FieldParser<ContactType> = (text) =>
  (CONTACT_TYPES as readonly string[]).includes(text) ? (text as ContactType) : fail(FIELD_MESSAGES.clientType);

export const parseEmail: FieldParser<string> = (text) => {
  const compact = text.replace(/\s+/g, "");
  return compact.length <= 254 && normalizeEmail(compact) ? compact : fail(FIELD_MESSAGES.emailInvalid);
};

export const parsePhone: FieldParser<string> = (text) => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= 40 && normalizePhone(clean) ? clean : fail(FIELD_MESSAGES.phoneInvalid);
};

/** Code postal français : « 77 000 » → « 77000 ». */
export const parsePostcode: FieldParser<string> = (text) => {
  const compact = text.replace(/\s+/g, "");
  return /^\d{5}$/.test(compact) ? compact : fail(FIELD_MESSAGES.postcodeInvalid);
};

export const parseServiceChoice: FieldParser<ServiceChoice> = (text) =>
  text === OTHER_SERVICE || isCatalogService(text) ? text : fail(FIELD_MESSAGES.serviceInvalid);

export const parseSurface: FieldParser<number> = (text) =>
  parseSurfaceM2(short(text)) ?? fail(FIELD_MESSAGES.surfaceInvalid);

export const parseQuantityValue: FieldParser<number> = (text) =>
  parseQuantity(short(text)) ?? fail(FIELD_MESSAGES.quantityInvalid);

export const parseFloorValue: FieldParser<number> = (text) => parseFloor(short(text)) ?? fail(FIELD_MESSAGES.floorInvalid);

export const parseSoilingLevel: FieldParser<SoilingLevel> = (text) =>
  (SOILING_LEVELS as readonly string[]).includes(text) ? (text as SoilingLevel) : fail(FIELD_MESSAGES.soilingInvalid);

export const parseYesNo: FieldParser<boolean> = (text) => {
  if (text === YES_VALUE) return true;
  if (text === NO_VALUE) return false;
  return fail(FIELD_MESSAGES.elevatorInvalid);
};

/** Choix dans une liste fermée (boutons du formulaire vitres). */
export function parseChoice<T extends string>(choices: readonly T[]): FieldParser<T> {
  return (text) => ((choices as readonly string[]).includes(text) ? (text as T) : fail(FIELD_MESSAGES.choiceInvalid));
}

/** Nombre de vitres d'un type : entier de 0 à 500 (« 12 »). */
export const parseWindowCount: FieldParser<number> = (text) => {
  const compact = text.replace(/\s+/g, "");
  if (!/^\d{1,3}$/.test(compact)) return fail(FIELD_MESSAGES.countInvalid);
  const n = Number(compact);
  return n <= WINDOW_COUNT_MAX ? n : fail(FIELD_MESSAGES.countInvalid);
};

/** Case cochée (valeur « oui ») ; toute autre valeur est refusée. */
export const parseChecked: FieldParser<true> = (text) => (text === YES_VALUE ? true : fail(FIELD_MESSAGES.invalidValue));

export const parseDateFlex: FieldParser<DateFlexChoice> = (text) =>
  Object.hasOwn(DATE_FLEX_LABELS, text) ? (text as DateFlexChoice) : fail(FIELD_MESSAGES.dateFlexInvalid);

const DAY_MS = 24 * 60 * 60 * 1000;
/** Une date souhaitée au-delà de deux ans est très probablement une erreur de saisie. */
const DESIRED_DATE_MAX_DAYS = 730;

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Plus petite date souhaitée acceptée (AAAA-MM-JJ) : la veille en temps universel (voir ci-dessous). */
export function earliestDesiredDate(now: Date): string {
  return isoDay(new Date(now.getTime() - DAY_MS));
}

/**
 * Date souhaitée (AAAA-MM-JJ du sélecteur de date, ou JJ/MM/AAAA saisie à la main).
 * Refuse une date passée. La comparaison se fait avec la veille en temps universel : selon le
 * fuseau de la personne, « aujourd'hui » peut déjà être hier ou demain pour le serveur, et l'on
 * préfère accepter la veille plutôt que refuser le jour même.
 */
export function parseDesiredDateValue(now: Date): FieldParser<string> {
  const earliest = earliestDesiredDate(now);
  const latest = isoDay(new Date(now.getTime() + DESIRED_DATE_MAX_DAYS * DAY_MS));
  return (text) => {
    const parsed = parseDesiredDate(short(text));
    if (!parsed || !("desiredDate" in parsed)) return fail(FIELD_MESSAGES.dateInvalid);
    if (parsed.desiredDate < earliest) return fail(FIELD_MESSAGES.datePast);
    if (parsed.desiredDate > latest) return fail(FIELD_MESSAGES.dateTooFar);
    return parsed.desiredDate;
  };
}

// ---------------------------------------------------------------------------
// Schémas Zod
// ---------------------------------------------------------------------------

/** Valeur brute d'un champ : une chaîne (champ absent du formulaire → chaîne vide). */
export function rawField() {
  return z.string({ error: FIELD_MESSAGES.invalidValue }).default("");
}

/** Champ obligatoire : `missing` si vide, sinon le message du lecteur si la valeur est refusée. */
export function requiredField<T>(missing: string, parse: FieldParser<T>) {
  return rawField().transform((raw, ctx): T => {
    const text = raw.trim();
    if (text === "") {
      ctx.addIssue({ code: "custom", message: missing });
      return z.NEVER;
    }
    const parsed = parse(text);
    if (parsed instanceof FieldIssue) {
      ctx.addIssue({ code: "custom", message: parsed.message });
      return z.NEVER;
    }
    return parsed;
  });
}

/** Champ facultatif : vide → `undefined`. */
export function optionalField<T>(parse: FieldParser<T>) {
  return rawField().transform((raw, ctx): T | undefined => {
    const text = raw.trim();
    if (text === "") return undefined;
    const parsed = parse(text);
    if (parsed instanceof FieldIssue) {
      ctx.addIssue({ code: "custom", message: parsed.message });
      return z.NEVER;
    }
    return parsed;
  });
}

/**
 * Premier message d'erreur de chaque champ connu, dans l'ordre des résultats fournis
 * (le message d'un résultat antérieur l'emporte).
 */
export function collectFieldErrors<K extends string>(
  results: ReadonlyArray<z.ZodSafeParseResult<unknown>>,
  isField: (value: unknown) => value is K,
): Partial<Record<K, string>> {
  const errors: Partial<Record<K, string>> = {};
  for (const result of results) {
    if (result.success) continue;
    for (const issue of result.error.issues) {
      const key = issue.path[0];
      if (isField(key) && errors[key] === undefined) errors[key] = issue.message;
    }
  }
  return errors;
}
