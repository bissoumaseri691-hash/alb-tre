import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  contacts,
  leadEvents,
  leads,
  messages,
  quotes,
  users,
  type Contact,
  type Lead,
  type LeadEvent,
  type Message,
  type NewLead,
  type Quote,
  type User,
} from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { ACTOR_TYPES, QUOTE_FIELDS, SEGMENTS, SERVICES, SOILING_LEVELS, isServiceKey, type ActorType } from "@/lib/domain";
import { CrmValidationError, LeadNotFoundError } from "./errors";
import { LEAD_EVENT_TYPES, recordLeadEvent } from "./events";
import { GEOCODED_LEAD_KEYS, RAW_LOCATION_LEAD_KEYS } from "./location";
import {
  cleanPostcodeText,
  cleanText,
  isRealIsoDate,
  isUuid,
  parseOrThrow,
  round2,
  stableStringify,
  withTransaction,
} from "./utils";

// ---------------------------------------------------------------------------
// Fiche de chiffrage
// ---------------------------------------------------------------------------

export type LeadDetailsPatch = Partial<
  Pick<
    Lead,
    | "service"
    | "segment"
    | "surfaceM2"
    | "rooms"
    | "quantity"
    | "soilingLevel"
    | "desiredDate"
    | "desiredDateText"
    | "floor"
    | "hasElevator"
    | "photos"
    | "options"
    | "missingFields"
    | "extracted"
    | "score"
    | "assignedTo"
    // Lieu d'intervention tel que saisi (par une personne ou par le client dans le formulaire
    // de complément). Les champs issus du géocodage ne se modifient que par updateLeadLocation().
    | "addressRaw"
    | "postcode"
    | "city"
  >
>;

const uuidText = z.string().refine(isUuid, "Identifiant invalide");

/** Validation du correctif : champ par champ, rien d'autre n'est accepté. */
export const LeadDetailsPatchSchema = z
  .object({
    service: z.string().refine(isServiceKey, "Service inconnu du catalogue").nullable(),
    segment: z.enum(SEGMENTS).nullable(),
    surfaceM2: z.number().finite().positive().max(9_999_999.99).nullable(),
    rooms: z.number().int().min(1).max(1_000).nullable(),
    quantity: z.number().int().min(1).max(100_000).nullable(),
    soilingLevel: z.enum(SOILING_LEVELS).nullable(),
    desiredDate: z.string().refine(isRealIsoDate, "Date AAAA-MM-JJ attendue").nullable(),
    desiredDateText: z.string().trim().max(200).nullable(),
    floor: z.number().int().min(-10).max(300).nullable(),
    hasElevator: z.boolean().nullable(),
    photos: z.array(z.string().trim().min(1).max(500)).max(50),
    options: z.record(z.string(), z.unknown()),
    missingFields: z.array(z.enum(QUOTE_FIELDS)),
    extracted: z.record(z.string(), z.unknown()).nullable(),
    /** Score de priorité, de 0 à 100. */
    score: z.number().int().min(0).max(100).nullable(),
    assignedTo: uuidText.nullable(),
    /** Lieu d'intervention saisi (texte libre, nettoyé) ; vide → null. */
    addressRaw: z.string().max(500).nullable(),
    postcode: z.string().max(20).nullable(),
    city: z.string().max(100).nullable(),
  })
  .partial()
  .strict();

const ActorSchema = z.object({ actorType: z.enum(ACTOR_TYPES), actorId: z.string().max(100).nullish() });

/**
 * Met à jour la fiche de chiffrage. Seuls les champs réellement modifiés sont écrits, et
 * l'événement `fiche_modifiee` liste leurs noms (pas leurs valeurs).
 * Si le service change sans segment explicite, le segment suit le catalogue.
 *
 * Lieu d'intervention : si l'adresse, le code postal ou la ville saisis changent, le résultat du
 * géocodage précédent (adresse normalisée, code INSEE, coordonnées, distance) est remis à vide
 * dans la même écriture — la demande doit être géocodée de nouveau (`lat` vide = à géocoder).
 * L'événement porte alors `geocodageReinitialise: true`.
 */
export async function updateLeadDetails(
  db: DbOrTx,
  leadId: string,
  patch: LeadDetailsPatch,
  actor: { actorType: ActorType; actorId?: string | null },
): Promise<Lead> {
  const data = parseOrThrow(LeadDetailsPatchSchema, patch, "Fiche de chiffrage");
  const who = parseOrThrow(ActorSchema, actor, "Auteur");
  if (!isUuid(leadId)) throw new LeadNotFoundError(leadId);

  const next: Record<string, unknown> = { ...data };
  if (typeof next.surfaceM2 === "number") next.surfaceM2 = round2(next.surfaceM2);
  if (typeof next.desiredDateText === "string") next.desiredDateText = next.desiredDateText || null;
  if (typeof next.addressRaw === "string") next.addressRaw = cleanText(next.addressRaw, 500);
  if (typeof next.postcode === "string") next.postcode = cleanPostcodeText(next.postcode);
  if (typeof next.city === "string") next.city = cleanText(next.city, 100);
  if (data.service && data.segment === undefined && isServiceKey(data.service)) {
    next.segment = SERVICES[data.service].segment;
  }

  return withTransaction(db, async (tx) => {
    const [current] = await tx.select().from(leads).where(eq(leads.id, leadId)).limit(1).for("update");
    if (!current) throw new LeadNotFoundError(leadId);

    if (data.assignedTo && data.assignedTo !== current.assignedTo) {
      const [assignee] = await tx
        .select({ id: users.id, active: users.active })
        .from(users)
        .where(eq(users.id, data.assignedTo))
        .limit(1);
      if (!assignee || !assignee.active) {
        throw new CrmValidationError("Fiche de chiffrage invalide : assignedTo : utilisateur introuvable ou désactivé.", [
          "assignedTo : utilisateur introuvable ou désactivé",
        ]);
      }
    }

    const changes: Partial<NewLead> = {};
    const changedKeys: string[] = [];
    for (const [key, value] of Object.entries(next)) {
      if (value === undefined) continue;
      const before = (current as Record<string, unknown>)[key];
      if (stableStringify(before ?? null) !== stableStringify(value ?? null)) {
        (changes as Record<string, unknown>)[key] = value;
        changedKeys.push(key);
      }
    }
    if (changedKeys.length === 0) return current;

    // Le lieu saisi a changé : l'ancien géocodage ne décrit plus cette demande.
    let geocodingReset = false;
    if (RAW_LOCATION_LEAD_KEYS.some((key) => changedKeys.includes(key))) {
      for (const key of GEOCODED_LEAD_KEYS) {
        if (current[key] != null) geocodingReset = true;
        changes[key] = null;
      }
    }

    const [updated] = await tx.update(leads).set(changes).where(eq(leads.id, leadId)).returning();
    await recordLeadEvent(tx, {
      leadId,
      type: LEAD_EVENT_TYPES.ficheModifiee,
      data: geocodingReset ? { changedKeys, geocodageReinitialise: true } : { changedKeys },
      actorType: who.actorType,
      actorId: who.actorId ?? null,
    });
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Notes d'appel
// ---------------------------------------------------------------------------

const NoteSchema = z.string().trim().min(1, "La note est vide.").max(5_000, "Note trop longue (5 000 caractères au plus).");

/** Ajoute une note d'appel (événement `note_appel`, auteur humain). */
export async function addLeadNote(db: DbOrTx, leadId: string, note: string, userId: string): Promise<void> {
  const text = parseOrThrow(NoteSchema, note, "Note");
  if (!isUuid(userId)) throw new Error("Utilisateur invalide.");
  if (!isUuid(leadId)) throw new LeadNotFoundError(leadId);
  const [lead] = await db.select({ id: leads.id }).from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!lead) throw new LeadNotFoundError(leadId);
  await recordLeadEvent(db, {
    leadId,
    type: LEAD_EVENT_TYPES.noteAppel,
    data: { note: text },
    actorType: "humain",
    actorId: userId,
  });
}

// ---------------------------------------------------------------------------
// Fiche lead complète
// ---------------------------------------------------------------------------

export type LeadDetail = {
  lead: Lead;
  contact: Contact;
  /** Du plus récent au plus ancien. */
  events: LeadEvent[];
  /** Du plus récent au plus ancien. */
  messages: Message[];
  /** De la version la plus récente à la plus ancienne. */
  quotes: Quote[];
  assignee: User | null;
};

/** Tout ce qu'affiche la fiche lead ; null si la demande n'existe pas. */
export async function getLeadDetail(db: DbOrTx, leadId: string): Promise<LeadDetail | null> {
  if (!isUuid(leadId)) return null;
  const [row] = await db
    .select({ lead: leads, contact: contacts })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(leads.id, leadId))
    .limit(1);
  if (!row) return null;

  const [events, leadMessages, leadQuotes, assigneeRows] = await Promise.all([
    db.select().from(leadEvents).where(eq(leadEvents.leadId, leadId)).orderBy(desc(leadEvents.createdAt), desc(leadEvents.id)),
    db.select().from(messages).where(eq(messages.leadId, leadId)).orderBy(desc(messages.createdAt), desc(messages.id)),
    db.select().from(quotes).where(eq(quotes.leadId, leadId)).orderBy(desc(quotes.version)),
    row.lead.assignedTo
      ? db.select().from(users).where(eq(users.id, row.lead.assignedTo)).limit(1)
      : Promise.resolve([] as User[]),
  ]);

  return {
    lead: row.lead,
    contact: row.contact,
    events,
    messages: leadMessages,
    quotes: leadQuotes,
    assignee: assigneeRows[0] ?? null,
  };
}
