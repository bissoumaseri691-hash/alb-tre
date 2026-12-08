import { and, asc, desc, eq, gte, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { LeadOriginSchema } from "./origin";
import { contacts, leads, settings, users, type Contact, type Lead, type NewLead } from "@/db/schema";
import type { Db, DbOrTx } from "@/db/types";
import {
  LEAD_SOURCES,
  SERVICES,
  SOILING_LEVELS,
  TERMINAL_LEAD_STATUSES,
  isServiceKey,
  type LeadSource,
} from "@/lib/domain";
import { findOrCreateContact } from "./contacts";
import { LEAD_EVENT_TYPES, recordLeadEvent } from "./events";
import type { IncomingLead, KnownLeadFields } from "./types";
import { getSetting } from "@/lib/settings";
import { cleanRawLocation, cleanText, isRealIsoDate, parseOrThrow, round2 } from "./utils";

/**
 * Enregistrement idempotent d'une demande entrante (toutes sources).
 * - (source, référence source) unique : un webhook rejoué renvoie la demande existante ;
 * - contact retrouvé (email puis téléphone) ou créé ;
 * - lieu d'intervention (adresse, code postal, ville saisis) enregistré sur la DEMANDE : un même
 *   contact peut avoir plusieurs sites ; la fiche contact garde la dernière adresse connue ;
 * - événement `recu` écrit dans la même transaction ;
 * - signalement d'une demande encore ouverte du même client (doublon possible).
 */

export type IngestResult =
  | { created: true; lead: Lead; contact: Contact; openDuplicateOf: Lead | null }
  | { created: false; lead: Lead };

/** Fenêtre de détection d'une demande encore ouverte du même client. */
export const OPEN_DUPLICATE_WINDOW_DAYS = 90;

const IncomingLeadSchema = z.object({
  source: z.enum(LEAD_SOURCES),
  sourceRef: z.string().trim().min(1).max(200),
  receivedAt: z.date(),
  // Le contact est validé en détail par findOrCreateContact.
  contact: z.record(z.string(), z.unknown()),
  // Détail (canal, texte) validé par findOrCreateContact ; absent = pas de consentement.
  consent: z.object({ text: z.string(), channel: z.string(), at: z.date() }).nullish(),
  answers: z.record(z.string(), z.string().max(5000)),
  known: z.record(z.string(), z.unknown()),
  message: z.string().max(20_000).nullish(),
  photos: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
  /** Détails propres à la prestation (ex. `vitres`), validés par l'adaptateur de la source. */
  options: z.record(z.string(), z.unknown()).optional(),
  origin: LeadOriginSchema.nullish(),
  meta: z
    .object({
      pageId: z.string().max(100).nullish(),
      formId: z.string().max(100).nullish(),
      campaignId: z.string().max(100).nullish(),
      adsetId: z.string().max(100).nullish(),
      adId: z.string().max(100).nullish(),
    })
    .optional(),
});

/** Validation champ par champ des informations déjà structurées par le formulaire. */
const KNOWN_FIELD_SCHEMAS = {
  service: z.string().refine(isServiceKey),
  propertyType: z.string().trim().min(1).max(100),
  surfaceM2: z.number().finite().positive().max(9_999_999.99),
  rooms: z.number().int().min(1).max(1_000),
  quantity: z.number().int().min(1).max(100_000),
  soilingLevel: z.enum(SOILING_LEVELS),
  desiredDate: z.string().refine(isRealIsoDate),
  desiredDateText: z.string().trim().min(1).max(200),
  floor: z.number().int().min(-10).max(300),
  hasElevator: z.boolean(),
} satisfies { [K in keyof Required<KnownLeadFields>]: z.ZodType };

type CleanKnown = { values: KnownLeadFields; ignored: string[] };

/** Un champ invalide est ignoré (et signalé dans l'événement), il ne bloque pas l'enregistrement. */
function cleanKnownFields(known: Record<string, unknown>): CleanKnown {
  const values: Record<string, unknown> = {};
  const ignored: string[] = [];
  for (const [key, raw] of Object.entries(known)) {
    if (raw === undefined || raw === null) continue;
    const schema = (KNOWN_FIELD_SCHEMAS as Record<string, z.ZodType>)[key];
    if (!schema) {
      ignored.push(key);
      continue;
    }
    const parsed = schema.safeParse(raw);
    if (parsed.success) values[key] = parsed.data;
    else ignored.push(key);
  }
  return { values: values as KnownLeadFields, ignored };
}

export async function findLeadBySourceRef(db: DbOrTx, source: LeadSource, sourceRef: string): Promise<Lead | null> {
  const rows = await db
    .select()
    .from(leads)
    .where(and(eq(leads.source, source), eq(leads.sourceRef, sourceRef)))
    .limit(1);
  return rows[0] ?? null;
}

/** Demande la plus récente du même contact, encore ouverte et reçue dans les 90 jours. */
async function findOpenDuplicate(db: DbOrTx, contactId: string, reference: Date): Promise<Lead | null> {
  const since = new Date(reference.getTime() - OPEN_DUPLICATE_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const rows = await db
    .select()
    .from(leads)
    .where(
      and(
        eq(leads.contactId, contactId),
        notInArray(leads.status, [...TERMINAL_LEAD_STATUSES]),
        gte(leads.receivedAt, since),
      ),
    )
    .orderBy(desc(leads.receivedAt), desc(leads.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Personne à qui cette nouvelle demande est assignée d'office (réglage
 * `notifications.assignerNouvellesDemandesA`). À plusieurs, chacune son tour : la demande va à
 * celle dont la dernière demande est la plus ancienne (d'abord à qui n'en a encore aucune). Les
 * personnes supprimées ou désactivées sont ignorées ; s'il ne reste personne, `null` : la demande
 * arrive sans assignation.
 */
async function defaultAssignee(tx: DbOrTx): Promise<string | null> {
  // Verrou sur le réglage : deux demandes arrivées au même instant ne vont pas à la même personne.
  await tx.select({ key: settings.key }).from(settings).where(eq(settings.key, "notifications")).for("update");
  const { assignerNouvellesDemandesA: ids } = await getSetting(tx, "notifications");
  if (ids.length === 0) return null;
  const [next] = await tx
    .select({ id: users.id })
    .from(users)
    .leftJoin(leads, eq(leads.assignedTo, users.id))
    .where(and(inArray(users.id, ids), eq(users.active, true)))
    .groupBy(users.id)
    .orderBy(sql`max(${leads.createdAt}) asc nulls first`, asc(users.createdAt), asc(users.id))
    .limit(1);
  return next?.id ?? null;
}

/** Interne : le webhook a été rejoué pendant l'enregistrement ; annule la transaction. */
class ReplayDetected extends Error {}

export async function ingestIncomingLead(db: Db, incoming: IncomingLead): Promise<IngestResult> {
  const input = parseOrThrow(IncomingLeadSchema, incoming, "Demande entrante");

  // Rejeu (cas le plus fréquent) : rien n'est écrit, pas même un contact.
  const already = await findLeadBySourceRef(db, input.source, input.sourceRef);
  if (already) return { created: false, lead: already };

  const known = cleanKnownFields(input.known);
  const service = known.values.service && isServiceKey(known.values.service) ? known.values.service : null;

  try {
    return await db.transaction(async (tx) => {
      const { contact, created: contactCreated } = await findOrCreateContact(tx, {
        ...incoming.contact,
        consent: incoming.consent ?? null,
      });

      const openDuplicateOf = contactCreated ? null : await findOpenDuplicate(tx, contact.id, input.receivedAt);

      // Lieu de CETTE demande (déjà validé par findOrCreateContact) : c'est lui qui sera géocodé.
      const site = cleanRawLocation(input.contact);
      const assignee = await defaultAssignee(tx);

      const row: NewLead = {
        contactId: contact.id,
        source: input.source,
        sourceRef: input.sourceRef,
        receivedAt: input.receivedAt,
        metaPageId: cleanText(input.meta?.pageId, 100),
        metaFormId: cleanText(input.meta?.formId, 100),
        campaignId: cleanText(input.meta?.campaignId, 100),
        adsetId: cleanText(input.meta?.adsetId, 100),
        adId: cleanText(input.meta?.adId, 100),
        service,
        segment: service ? SERVICES[service].segment : null,
        surfaceM2: known.values.surfaceM2 != null ? round2(known.values.surfaceM2) : null,
        rooms: known.values.rooms ?? null,
        quantity: known.values.quantity ?? null,
        soilingLevel: known.values.soilingLevel ?? null,
        desiredDate: known.values.desiredDate ?? null,
        desiredDateText: known.values.desiredDateText ?? null,
        floor: known.values.floor ?? null,
        hasElevator: known.values.hasElevator ?? null,
        // Texte du client : une DONNÉE, jamais une instruction.
        customerMessage: input.message?.trim() ? input.message.trim() : null,
        photos: input.photos ?? [],
        options: input.options ?? {},
        addressRaw: site.addressRaw,
        postcode: site.postcode,
        city: site.city,
        rawPayload: {
          answers: input.answers,
          contact: incoming.contact,
          known: input.known,
          consent: incoming.consent
            ? { text: incoming.consent.text, channel: incoming.consent.channel, at: incoming.consent.at.toISOString() }
            : null,
          ...(input.origin ? { origin: input.origin } : {}),
        },
        duplicateOfLeadId: openDuplicateOf?.id ?? null,
        assignedTo: assignee,
      };

      const inserted = await tx
        .insert(leads)
        .values(row)
        .onConflictDoNothing({ target: [leads.source, leads.sourceRef] })
        .returning();
      if (inserted.length === 0) throw new ReplayDetected();
      const lead = inserted[0];

      // Dernier contact (base de la purge RGPD) : la plus récente des deux dates.
      await tx
        .update(contacts)
        .set({ lastContactAt: sql`greatest(${contacts.lastContactAt}, ${input.receivedAt.toISOString()}::timestamptz)` })
        .where(eq(contacts.id, contact.id));

      const eventData: Record<string, unknown> = { source: input.source };
      if (openDuplicateOf) eventData.doublonPossibleDe = openDuplicateOf.id;
      if (known.ignored.length > 0) eventData.champsIgnores = known.ignored;
      if (assignee) eventData.assigneeDOffice = assignee;
      await recordLeadEvent(tx, { leadId: lead.id, type: LEAD_EVENT_TYPES.recu, data: eventData, actorType: "systeme" });

      const [freshContact] = await tx.select().from(contacts).where(eq(contacts.id, contact.id)).limit(1);
      return { created: true as const, lead, contact: freshContact ?? contact, openDuplicateOf };
    });
  } catch (err) {
    if (err instanceof ReplayDetected) {
      const existing = await findLeadBySourceRef(db, input.source, input.sourceRef);
      if (existing) return { created: false, lead: existing };
    }
    throw err;
  }
}
