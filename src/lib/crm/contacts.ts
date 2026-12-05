import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { contacts, type Contact, type NewContact } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { CONTACT_TYPES } from "@/lib/domain";
import { ContactNotFoundError } from "./errors";
import { normalizeEmail, normalizePhone } from "./normalize";
import type { IncomingLead } from "./types";
import {
  cleanRawLocation,
  cleanText,
  isUniqueViolation,
  isUuid,
  lockKeys,
  parseOrThrow,
  round2,
  withTransaction,
} from "./utils";

/**
 * Contacts : dédoublonnage d'un même client arrivé par deux canaux (email normalisé d'abord,
 * puis téléphone E.164), sans jamais écraser une donnée connue.
 *
 * Adresse : le lieu d'intervention appartient à la DEMANDE (`leads`, voir location.ts) ; la
 * fiche contact n'en garde que la dernière adresse connue.
 */

/** Index unique partiel sur l'email normalisé (src/db/schema.ts). */
const EMAIL_UNIQUE_INDEX = "contacts_email_normalized_uq";

export type ContactInput = IncomingLead["contact"] & { consent: IncomingLead["consent"] };

export type FindOrCreateContactResult = {
  contact: Contact;
  matchedBy: "email" | "phone" | null;
  created: boolean;
};

const ConsentSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  channel: z.enum(["meta_form", "site_form", "saisie_manuelle"]),
  at: z.date(),
});

const ContactInputSchema = z.object({
  type: z.enum(CONTACT_TYPES).nullish(),
  firstName: z.string().nullish(),
  lastName: z.string().nullish(),
  fullName: z.string().nullish(),
  companyName: z.string().nullish(),
  siret: z.string().nullish(),
  email: z.string().nullish(),
  phone: z.string().nullish(),
  address: z.string().nullish(),
  postcode: z.string().nullish(),
  city: z.string().nullish(),
  consent: ConsentSchema.nullish(),
});

/** Sépare un nom complet : premier mot = prénom, le reste = nom. */
export function splitFullName(fullName: string | null | undefined): { firstName: string | null; lastName: string | null } {
  const parts = (fullName ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: null, lastName: null };
  if (parts.length === 1) return { firstName: parts[0], lastName: null };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

/** Complète prénom/nom à partir du nom complet quand la source ne les sépare pas. */
function resolveNames(
  firstName: string | null,
  lastName: string | null,
  fullName: string | null,
): { firstName: string | null; lastName: string | null } {
  if (!fullName || (firstName && lastName)) return { firstName, lastName };
  if (!firstName && !lastName) return splitFullName(fullName);
  const lowerFull = fullName.toLowerCase();
  if (firstName && !lastName && lowerFull.startsWith(`${firstName.toLowerCase()} `)) {
    return { firstName, lastName: fullName.slice(firstName.length).trim() || null };
  }
  if (!firstName && lastName && lowerFull.endsWith(` ${lastName.toLowerCase()}`)) {
    return { firstName: fullName.slice(0, fullName.length - lastName.length).trim() || null, lastName };
  }
  return { firstName, lastName };
}

/** Données du contact entrant, nettoyées et normalisées. */
type CleanContact = {
  type: (typeof CONTACT_TYPES)[number] | null;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  siret: string | null;
  /** Email tel que saisi (nettoyé), uniquement s'il est valide. */
  email: string | null;
  emailNormalized: string | null;
  /** Téléphone tel que saisi (lisible par un humain), même si non valide. */
  phone: string | null;
  phoneE164: string | null;
  addressRaw: string | null;
  postcode: string | null;
  city: string | null;
  consent: z.infer<typeof ConsentSchema> | null;
};

function cleanContactInput(input: ContactInput): CleanContact {
  const data = parseOrThrow(ContactInputSchema, input, "Contact");
  const names = resolveNames(cleanText(data.firstName, 100), cleanText(data.lastName, 100), cleanText(data.fullName, 200));
  const emailNormalized = normalizeEmail(data.email);
  const phoneRaw = cleanText(data.phone, 40);
  const siret = (data.siret ?? "").replace(/\s+/g, "");
  return {
    type: data.type ?? null,
    firstName: names.firstName ? names.firstName.slice(0, 100) : null,
    lastName: names.lastName ? names.lastName.slice(0, 100) : null,
    companyName: cleanText(data.companyName, 200),
    siret: /^\d{14}$/.test(siret) ? siret : null,
    email: emailNormalized ? (cleanText(data.email, 254) ?? emailNormalized).replace(/\s+/g, "") : null,
    emailNormalized,
    phone: phoneRaw,
    phoneE164: normalizePhone(phoneRaw),
    ...cleanRawLocation(data),
    consent: data.consent ? { ...data.consent, text: data.consent.text.trim() } : null,
  };
}

async function findBy(db: DbOrTx, column: typeof contacts.emailNormalized | typeof contacts.phoneE164, value: string) {
  // Plusieurs fiches possibles (historique) : la plus ancienne fait référence.
  const rows = await db
    .select()
    .from(contacts)
    .where(eq(column, value))
    .orderBy(asc(contacts.createdAt), asc(contacts.id))
    .limit(1);
  return rows[0] ?? null;
}

/** Champs à compléter sur une fiche existante : seulement ceux qui sont vides en base. */
function buildFillPatch(existing: Contact, input: CleanContact): Partial<NewContact> {
  const patch: Partial<NewContact> = {};
  const fillable = ["firstName", "lastName", "companyName", "siret", "addressRaw", "postcode", "city"] as const;
  for (const key of fillable) {
    if (existing[key] == null && input[key] != null) patch[key] = input[key];
  }
  // Email et téléphone vont par paires (valeur saisie + valeur normalisée).
  if (existing.emailNormalized == null && input.emailNormalized) {
    patch.email = input.email;
    patch.emailNormalized = input.emailNormalized;
  }
  if (existing.phoneE164 == null && input.phoneE164) {
    patch.phone = input.phone;
    patch.phoneE164 = input.phoneE164;
  } else if (existing.phone == null && existing.phoneE164 == null && input.phone) {
    patch.phone = input.phone;
  }
  // Consentement : enregistré seulement s'il n'y en a pas déjà un (on garde la preuve d'origine).
  if (input.consent && existing.consentAt == null) {
    patch.consentAt = input.consent.at;
    patch.consentText = input.consent.text;
    patch.consentChannel = input.consent.channel;
  }
  // « pro » est conservé : un contact est requalifié en pro, jamais rétrogradé automatiquement.
  if (input.type === "pro" && existing.type !== "pro") patch.type = "pro";
  return patch;
}

/** Une tentative : recherche (email, puis téléphone), puis complément de la fiche ou création. */
async function findOrCreateOnce(tx: DbOrTx, clean: CleanContact): Promise<FindOrCreateContactResult> {
  let existing: Contact | null = null;
  let matchedBy: "email" | "phone" | null = null;
  if (clean.emailNormalized) {
    existing = await findBy(tx, contacts.emailNormalized, clean.emailNormalized);
    if (existing) matchedBy = "email";
  }
  if (!existing && clean.phoneE164) {
    existing = await findBy(tx, contacts.phoneE164, clean.phoneE164);
    if (existing) matchedBy = "phone";
  }

  if (existing) {
    const patch = buildFillPatch(existing, clean);
    if (Object.keys(patch).length === 0) return { contact: existing, matchedBy, created: false };
    const [updated] = await tx.update(contacts).set(patch).where(eq(contacts.id, existing.id)).returning();
    return { contact: updated, matchedBy, created: false };
  }

  const [created] = await tx
    .insert(contacts)
    .values({
      type: clean.type ?? (clean.companyName || clean.siret ? "pro" : "particulier"),
      firstName: clean.firstName,
      lastName: clean.lastName,
      companyName: clean.companyName,
      siret: clean.siret,
      email: clean.email,
      emailNormalized: clean.emailNormalized,
      phone: clean.phone,
      phoneE164: clean.phoneE164,
      addressRaw: clean.addressRaw,
      postcode: clean.postcode,
      city: clean.city,
      consentAt: clean.consent?.at ?? null,
      consentText: clean.consent?.text ?? null,
      consentChannel: clean.consent?.channel ?? null,
    })
    .returning();
  return { contact: created, matchedBy: null, created: true };
}

/**
 * Retrouve le contact (email normalisé, puis téléphone E.164) ou le crée.
 * Sur correspondance : ne complète que les champs vides, n'écrase jamais une donnée existante
 * (ni par une autre valeur, ni par du vide), enregistre le consentement s'il n'y en avait pas.
 *
 * Concurrence : deux arrivées simultanées du même client sont sérialisées par des verrous
 * consultatifs. En dernier recours (fiche créée par une écriture qui n'a pas pris ces verrous),
 * l'index unique sur l'email refuse le doublon : la tentative est annulée (point de sauvegarde),
 * puis rejouée une fois — la relecture trouve alors la fiche existante. La fonction ne remonte
 * donc jamais une violation d'unicité due à une arrivée simultanée.
 */
export async function findOrCreateContact(db: DbOrTx, input: ContactInput): Promise<FindOrCreateContactResult> {
  const clean = cleanContactInput(input);

  return withTransaction(db, async (tx) => {
    // Deux demandes simultanées du même client ne doivent pas créer deux fiches.
    await lockKeys(tx, [
      clean.emailNormalized && `crm:contact:email:${clean.emailNormalized}`,
      clean.phoneE164 && `crm:contact:phone:${clean.phoneE164}`,
    ]);

    try {
      // Point de sauvegarde : une erreur SQL n'invalide pas la transaction englobante.
      return await withTransaction(tx, (attempt) => findOrCreateOnce(attempt, clean));
    } catch (err) {
      if (!isUniqueViolation(err, EMAIL_UNIQUE_INDEX)) throw err;
      // Fiche créée entre notre lecture et notre écriture : on relit (une seule nouvelle tentative).
      return await withTransaction(tx, (attempt) => findOrCreateOnce(attempt, clean));
    }
  });
}

// ---------------------------------------------------------------------------
// Localisation (résultat du géocodage)
// ---------------------------------------------------------------------------

export const LocationSchema = z.object({
  addressLabel: z.string().trim().max(500).nullable(),
  postcode: z.string().trim().max(20).nullable(),
  city: z.string().trim().max(100).nullable(),
  citycode: z.string().trim().max(10).nullable(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  distanceKm: z.number().min(0).max(99_999),
});

/** Résultat d'un géocodage : adresse normalisée (BAN), coordonnées, distance au dépôt. */
export type ContactLocation = z.infer<typeof LocationSchema>;

/**
 * Enregistre sur la fiche CONTACT l'adresse normalisée (BAN), les coordonnées et la distance au
 * dépôt : c'est sa « dernière adresse connue ». Le code postal et la ville saisis ne sont
 * remplacés que par une valeur non vide.
 *
 * Le contrôle de zone et la distance d'une demande se lisent sur la DEMANDE : utiliser
 * `updateLeadLocation()` (location.ts), qui recopie ensuite le lieu ici.
 */
export async function updateContactLocation(db: DbOrTx, contactId: string, loc: ContactLocation): Promise<void> {
  if (!isUuid(contactId)) throw new ContactNotFoundError(contactId);
  const data = parseOrThrow(LocationSchema, loc, "Localisation");
  const patch: Partial<NewContact> = {
    addressLabel: data.addressLabel || null,
    citycode: data.citycode || null,
    lat: data.lat,
    lng: data.lng,
    distanceKm: round2(data.distanceKm),
  };
  if (data.postcode) patch.postcode = data.postcode;
  if (data.city) patch.city = data.city;
  const updated = await db.update(contacts).set(patch).where(eq(contacts.id, contactId)).returning({ id: contacts.id });
  if (updated.length === 0) throw new ContactNotFoundError(contactId);
}
