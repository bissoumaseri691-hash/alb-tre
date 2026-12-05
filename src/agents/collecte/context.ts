import { eq } from "drizzle-orm";
import { contacts, leads, type Contact, type Lead } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { LeadNotFoundError } from "@/lib/crm";
import { isUuid } from "@/lib/crm/utils";
import { INBOUND_SOURCES } from "@/lib/domain";

/** Demande et contact chargés ensemble au début de chaque étape. */
export type LeadContext = { lead: Lead; contact: Contact };

/** Charge la demande ; `LeadNotFoundError` si l'identifiant est inconnu ou mal formé. */
export async function loadLead(db: DbOrTx, leadId: string): Promise<Lead> {
  if (!isUuid(leadId)) throw new LeadNotFoundError(leadId);
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!lead) throw new LeadNotFoundError(leadId);
  return lead;
}

/** Charge la demande et son contact ; `LeadNotFoundError` si la demande n'existe pas. */
export async function loadLeadContext(db: DbOrTx, leadId: string): Promise<LeadContext> {
  if (!isUuid(leadId)) throw new LeadNotFoundError(leadId);
  const [row] = await db
    .select({ lead: leads, contact: contacts })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(leads.id, leadId))
    .limit(1);
  if (!row) throw new LeadNotFoundError(leadId);
  return row;
}

/** L'agent 1 ne traite que les demandes entrantes (Meta Lead Ads, formulaire du site). */
export function isInboundLead(lead: Pick<Lead, "source">): boolean {
  return INBOUND_SOURCES.includes(lead.source);
}
