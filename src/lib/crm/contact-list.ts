import { and, count, desc, eq, inArray, max, ne, notInArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { contacts, leads } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import {
  CONTACT_TYPES,
  TERMINAL_LEAD_STATUSES,
  type ContactType,
  type LeadSource,
  type LeadStatus,
} from "@/lib/domain";
import { ContactNotFoundError } from "./errors";
import { contactSearchCondition } from "./search";
import { isUuid, parseOrThrow } from "./utils";

/**
 * Lectures des contacts (lecture seule) : liste avec recherche, et demandes d'un même contact.
 *
 * Cloisonnement : avec `assignedTo`, seules les demandes assignées à cette personne comptent —
 * nombre de demandes, dernière demande, demandes listées — et un contact sans aucune de ces
 * demandes n'apparaît pas. Un employé ne devine donc ni l'existence ni le nombre des demandes
 * qui ne lui sont pas confiées.
 */

/** Nombre maximal de contacts renvoyés par `listContacts`. */
export const CONTACTS_LIMIT = 200;

/** Nombre maximal de demandes renvoyées par `listContactLeads`. */
export const CONTACT_LEADS_LIMIT = 50;

export type ContactListFilters = {
  /** Prénom, nom, société, ville, code postal, email ou téléphone (formats libres). */
  search?: string;
  type?: ContactType;
  /** Ne compter que les demandes assignées à cette personne (employé). */
  assignedTo?: string;
};

/** Demande la plus récente d'un contact (parmi celles qui comptent). */
export type ContactLastLead = {
  id: string;
  status: LeadStatus;
  source: LeadSource;
  service: string | null;
  receivedAt: Date;
};

export type ContactListItem = {
  id: string;
  type: ContactType;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  email: string | null;
  phoneE164: string | null;
  /** Dernière adresse connue du contact. */
  postcode: string | null;
  city: string | null;
  consentAt: Date | null;
  oppositionAt: Date | null;
  createdAt: Date;
  leadCount: number;
  /** Demandes qui ne sont ni signées, ni perdues, ni rejetées. */
  openLeadCount: number;
  lastLead: ContactLastLead | null;
};

export type ContactListResult = {
  items: ContactListItem[];
  /** Vrai si d'autres contacts correspondent au-delà de `CONTACTS_LIMIT`. */
  truncated: boolean;
};

const FiltersSchema = z.object({
  search: z.string().max(200).optional(),
  type: z.enum(CONTACT_TYPES).optional(),
  assignedTo: z.string().refine(isUuid, "Identifiant invalide").optional(),
});

/** Jointure des demandes qui comptent pour ce contact. */
function leadScope(assignedTo: string | undefined): SQL {
  const sameContact = eq(leads.contactId, contacts.id);
  return assignedTo ? (and(sameContact, eq(leads.assignedTo, assignedTo)) as SQL) : sameContact;
}

/**
 * Contacts filtrés, du plus récemment actif au plus ancien (date de la dernière demande, puis
 * date de création). Au plus `CONTACTS_LIMIT` ; `truncated` dit s'il y en a d'autres.
 */
export async function listContacts(db: DbOrTx, filters: ContactListFilters = {}): Promise<ContactListResult> {
  const f = parseOrThrow(FiltersSchema, filters, "Filtres des contacts");
  const where: Array<SQL | undefined> = [];
  if (f.type) where.push(eq(contacts.type, f.type));
  // Recherche sur la dernière adresse connue du contact.
  if (f.search) where.push(contactSearchCondition(f.search, { city: contacts.city, postcode: contacts.postcode }));

  const lastReceivedAt = max(leads.receivedAt);
  const base = db
    .select({
      id: contacts.id,
      type: contacts.type,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      companyName: contacts.companyName,
      email: contacts.email,
      phoneE164: contacts.phoneE164,
      postcode: contacts.postcode,
      city: contacts.city,
      consentAt: contacts.consentAt,
      oppositionAt: contacts.oppositionAt,
      createdAt: contacts.createdAt,
      leadCount: count(leads.id),
      openLeadCount: sql<number>`count(${leads.id}) filter (where ${notInArray(leads.status, [...TERMINAL_LEAD_STATUSES])})`.mapWith(Number),
    })
    .from(contacts);
  // Employé : jointure interne (un contact sans demande assignée n'apparaît pas).
  const joined = f.assignedTo
    ? base.innerJoin(leads, leadScope(f.assignedTo))
    : base.leftJoin(leads, leadScope(undefined));

  const rows = await joined
    .where(and(...where))
    .groupBy(contacts.id)
    .orderBy(sql`${lastReceivedAt} desc nulls last`, desc(contacts.createdAt), desc(contacts.id))
    .limit(CONTACTS_LIMIT + 1);

  const truncated = rows.length > CONTACTS_LIMIT;
  const page = truncated ? rows.slice(0, CONTACTS_LIMIT) : rows;
  const ids = page.filter((r) => r.leadCount > 0).map((r) => r.id);

  const lastLeads = new Map<string, ContactLastLead>();
  if (ids.length > 0) {
    const latest = await db
      .selectDistinctOn([leads.contactId], {
        contactId: leads.contactId,
        id: leads.id,
        status: leads.status,
        source: leads.source,
        service: leads.service,
        receivedAt: leads.receivedAt,
      })
      .from(leads)
      .where(and(inArray(leads.contactId, ids), f.assignedTo ? eq(leads.assignedTo, f.assignedTo) : undefined))
      .orderBy(leads.contactId, desc(leads.receivedAt), desc(leads.id));
    for (const { contactId, ...lead } of latest) lastLeads.set(contactId, lead);
  }

  return {
    items: page.map((r) => ({ ...r, lastLead: lastLeads.get(r.id) ?? null })),
    truncated,
  };
}

export type ContactLeadsOptions = {
  /** Demande à ne pas lister (celle de la fiche affichée). */
  excludeLeadId?: string;
  /** Ne lister que les demandes assignées à cette personne (employé). */
  assignedTo?: string;
};

export type ContactLeadItem = ContactLastLead & {
  /** Ville du lieu de CETTE demande (un syndic a plusieurs sites) ; null si non renseignée. */
  city: string | null;
};

const ContactLeadsOptionsSchema = z.object({
  excludeLeadId: z.string().refine(isUuid, "Identifiant invalide").optional(),
  assignedTo: z.string().refine(isUuid, "Identifiant invalide").optional(),
});

/** Demandes d'un contact, de la plus récente à la plus ancienne (au plus `CONTACT_LEADS_LIMIT`). */
export async function listContactLeads(
  db: DbOrTx,
  contactId: string,
  options: ContactLeadsOptions = {},
): Promise<ContactLeadItem[]> {
  if (!isUuid(contactId)) throw new ContactNotFoundError(contactId);
  const o = parseOrThrow(ContactLeadsOptionsSchema, options, "Demandes du contact");
  return db
    .select({
      id: leads.id,
      status: leads.status,
      source: leads.source,
      service: leads.service,
      receivedAt: leads.receivedAt,
      city: leads.city,
    })
    .from(leads)
    .where(
      and(
        eq(leads.contactId, contactId),
        o.excludeLeadId ? ne(leads.id, o.excludeLeadId) : undefined,
        o.assignedTo ? eq(leads.assignedTo, o.assignedTo) : undefined,
      ),
    )
    .orderBy(desc(leads.receivedAt), desc(leads.id))
    .limit(CONTACT_LEADS_LIMIT);
}
