import { type SQL, and, desc, eq, inArray, not, sql } from "drizzle-orm";
import { z } from "zod";
import { contacts, leads } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { LEAD_SOURCES, LEAD_STATUSES, SEGMENTS, type LeadSource, type LeadStatus, type RejectionReason, type Segment, VEILLE_SOURCES } from "@/lib/domain";
import { contactSearchCondition } from "./search";
import { isUuid, parseOrThrow } from "./utils";

/** Nombre maximal de cartes renvoyées au pipeline. */
export const PIPELINE_LIMIT = 500;

export type PipelineFilters = {
  source?: LeadSource;
  segment?: Segment;
  assignedTo?: string;
  /** Statuts à afficher ; absent ou vide = tous. */
  statuses?: LeadStatus[];
  /** Prénom, nom, société, ville, email ou téléphone (formats libres). */
  search?: string;
};

/**
 * Carte du pipeline : données minimales (prénom seul, ville, distance).
 * `city` et `distanceKm` sont ceux du lieu de la DEMANDE ; à défaut de tout lieu sur la demande
 * (demande antérieure, source sans adresse), ceux de la dernière adresse connue du contact.
 */
export type PipelineLead = {
  id: string;
  status: LeadStatus;
  source: LeadSource;
  segment: Segment | null;
  service: string | null;
  firstName: string | null;
  city: string | null;
  distanceKm: number | null;
  receivedAt: Date;
  assignedTo: string | null;
  missingFields: string[];
  rejectionReason: RejectionReason | null;
};

const FiltersSchema = z.object({
  source: z.enum(LEAD_SOURCES).optional(),
  segment: z.enum(SEGMENTS).optional(),
  assignedTo: z.string().refine(isUuid, "Identifiant invalide").optional(),
  statuses: z.array(z.enum(LEAD_STATUSES)).optional(),
  search: z.string().max(200).optional(),
});

/**
 * Vrai si la demande porte son propre lieu (saisi ou géocodé). Le repli sur le contact se fait
 * en bloc : on ne mélange jamais la ville d'un site avec la distance d'un autre.
 */
const leadHasOwnLocation = sql`(${leads.addressRaw} is not null or ${leads.postcode} is not null or ${leads.city} is not null or ${leads.lat} is not null)`;
const effectiveCity = sql<string | null>`case when ${leadHasOwnLocation} then ${leads.city} else ${contacts.city} end`;
const effectivePostcode = sql<string | null>`case when ${leadHasOwnLocation} then ${leads.postcode} else ${contacts.postcode} end`;
/** `numeric` lu hors colonne typée : le pilote renvoie du texte, converti à la lecture. */
const effectiveDistanceKm = sql<string | number | null>`case when ${leadHasOwnLocation} then ${leads.distanceKm} else ${contacts.distanceKm} end`;

/** Demandes du pipeline (contact joint), filtrées, de la plus récente à la plus ancienne. */
export async function listLeadsForPipeline(db: DbOrTx, filters: PipelineFilters = {}): Promise<PipelineLead[]> {
  const f = parseOrThrow(FiltersSchema, filters, "Filtres du pipeline");
  const where: Array<SQL | undefined> = [];
  if (f.source) where.push(eq(leads.source, f.source));
  // Prospects de la veille encore « nouveaux » : dans l'écran Veille, pas dans le pipeline.
  where.push(not(and(inArray(leads.source, [...VEILLE_SOURCES]), eq(leads.status, "nouveau"))!));
  if (f.segment) where.push(eq(leads.segment, f.segment));
  if (f.assignedTo) where.push(eq(leads.assignedTo, f.assignedTo));
  if (f.statuses && f.statuses.length > 0) where.push(inArray(leads.status, f.statuses));
  if (f.search) where.push(contactSearchCondition(f.search, { city: effectiveCity, postcode: effectivePostcode }));

  const rows = await db
    .select({
      id: leads.id,
      status: leads.status,
      source: leads.source,
      segment: leads.segment,
      service: leads.service,
      firstName: contacts.firstName,
      city: effectiveCity,
      distanceKm: effectiveDistanceKm,
      receivedAt: leads.receivedAt,
      assignedTo: leads.assignedTo,
      missingFields: leads.missingFields,
      rejectionReason: leads.rejectionReason,
    })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(and(...where))
    .orderBy(desc(leads.receivedAt), desc(leads.id))
    .limit(PIPELINE_LIMIT);

  return rows.map((r) => ({ ...r, distanceKm: r.distanceKm == null ? null : Number(r.distanceKm) }));
}
