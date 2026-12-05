/**
 * Liste des contacts (étape 6g) et encart « Autres demandes de ce contact » de la fiche lead.
 * Lecture seule : les modifications se font sur la fiche d'une demande.
 *
 * Droits (appliqués ici, pas dans l'interface) :
 * - propriétaire (`leads:view_all`) : tous les contacts et toutes leurs demandes ;
 * - employé (`leads:view_assigned`) : seulement les contacts de SES demandes, et seulement
 *   ces demandes-là (nombre, dernière demande, autres demandes) ;
 * - sans l'un de ces droits : rien.
 */
import "server-only";
import { z } from "zod";
import type { DbOrTx } from "@/db/types";
import { can, type CurrentUser } from "@/lib/auth";
import { listContactLeads, listContacts } from "@/lib/crm";
import { CONTACT_TYPES, type ContactType, type LeadStatus } from "@/lib/domain";
import {
  CONTACT_TYPE_LABELS,
  formatDate,
  formatPhone,
  formatRelativeTime,
  leadSourceLabel,
  serviceLabel,
} from "./format";

// ---------------------------------------------------------------------------
// Recherche (paramètres d'URL)
// ---------------------------------------------------------------------------

export type ContactsSearch = { q?: string; type?: ContactType };

const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => {
    const value = first(v);
    return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
  }, schema.optional().catch(undefined));

const ContactsSearchSchema = z.object({
  q: optional(z.string().max(100)),
  type: optional(z.enum(CONTACT_TYPES)),
});

/** Recherche lue dans l'URL ; une valeur invalide est ignorée (jamais d'erreur). */
export function parseContactsSearch(params: Record<string, string | string[] | undefined>): ContactsSearch {
  const parsed = ContactsSearchSchema.parse(params);
  return Object.fromEntries(Object.entries(parsed).filter(([, v]) => v !== undefined)) as ContactsSearch;
}

// ---------------------------------------------------------------------------
// Portée selon le rôle
// ---------------------------------------------------------------------------

type Scope = { kind: "all" } | { kind: "assigned"; userId: string } | { kind: "none" };

function scopeOf(user: Pick<CurrentUser, "id" | "role">): Scope {
  if (can(user, "leads:view_all")) return { kind: "all" };
  if (can(user, "leads:view_assigned")) return { kind: "assigned", userId: user.id };
  return { kind: "none" };
}

// ---------------------------------------------------------------------------
// Liste
// ---------------------------------------------------------------------------

export type ContactRow = {
  id: string;
  /** Prénom et nom, sinon société, sinon « Sans nom ». */
  name: string;
  /** Société (affichée sous le nom quand le nom est connu). */
  company: string | null;
  typeLabel: string;
  email: string | null;
  phone: string;
  /** « 77000 Melun » (dernière adresse connue) ; null si inconnue. */
  place: string | null;
  leadCount: number;
  openLeadCount: number;
  lastLead: {
    id: string;
    status: LeadStatus;
    service: string;
    source: string;
    age: string;
  } | null;
  opposition: boolean;
  /** Consentement enregistré (sinon les messages automatiques sont bloqués). */
  consent: boolean;
};

export type ContactsData = {
  rows: ContactRow[];
  truncated: boolean;
  /** Vrai si la liste porte sur tous les contacts (propriétaire). */
  seesAll: boolean;
};

function contactName(c: { firstName: string | null; lastName: string | null; companyName: string | null }): string {
  const person = [c.firstName, c.lastName].map((v) => v?.trim()).filter(Boolean).join(" ");
  return person || c.companyName?.trim() || "Sans nom";
}

/** Contacts visibles par un utilisateur VÉRIFIÉ, filtrés par la recherche. */
export async function loadContacts(
  db: DbOrTx,
  user: Pick<CurrentUser, "id" | "role">,
  search: ContactsSearch,
  now: Date,
): Promise<ContactsData> {
  const scope = scopeOf(user);
  if (scope.kind === "none") return { rows: [], truncated: false, seesAll: false };

  const { items, truncated } = await listContacts(db, {
    search: search.q,
    type: search.type,
    assignedTo: scope.kind === "assigned" ? scope.userId : undefined,
  });

  const rows: ContactRow[] = items.map((c) => {
    const name = contactName(c);
    const company = c.companyName?.trim() || null;
    const place = [c.postcode, c.city].map((v) => v?.trim()).filter(Boolean).join(" ");
    return {
      id: c.id,
      name,
      company: company && company !== name ? company : null,
      typeLabel: CONTACT_TYPE_LABELS[c.type],
      email: c.email,
      phone: formatPhone(c.phoneE164),
      place: place || null,
      leadCount: c.leadCount,
      openLeadCount: c.openLeadCount,
      lastLead: c.lastLead
        ? {
            id: c.lastLead.id,
            status: c.lastLead.status,
            service: serviceLabel(c.lastLead.service),
            source: leadSourceLabel(c.lastLead.source),
            age: formatRelativeTime(c.lastLead.receivedAt, now),
          }
        : null,
      opposition: c.oppositionAt !== null,
      consent: c.consentAt !== null,
    };
  });

  return { rows, truncated, seesAll: scope.kind === "all" };
}

// ---------------------------------------------------------------------------
// Fiche lead : autres demandes du même contact
// ---------------------------------------------------------------------------

export type OtherLeadView = {
  id: string;
  status: LeadStatus;
  service: string;
  source: string;
  city: string | null;
  /** « 9 nov. 2026 » */
  receivedOn: string;
};

/**
 * Autres demandes du contact de la demande affichée, visibles par l'utilisateur (un employé ne
 * voit que celles qui lui sont assignées). La demande affichée est exclue.
 */
export async function loadOtherLeads(
  db: DbOrTx,
  user: Pick<CurrentUser, "id" | "role">,
  lead: { id: string; contactId: string },
): Promise<OtherLeadView[]> {
  const scope = scopeOf(user);
  if (scope.kind === "none") return [];
  const rows = await listContactLeads(db, lead.contactId, {
    excludeLeadId: lead.id,
    assignedTo: scope.kind === "assigned" ? scope.userId : undefined,
  });
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    service: serviceLabel(r.service),
    source: leadSourceLabel(r.source),
    city: r.city?.trim() || null,
    receivedOn: formatDate(r.receivedAt),
  }));
}
