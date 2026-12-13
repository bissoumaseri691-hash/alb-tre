import { and, count, desc, eq, type SQL } from "drizzle-orm";
import { z } from "zod";
import { approvals, contacts, leads } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { APPROVAL_STATUSES, APPROVAL_TYPES, type ApprovalStatus, type ApprovalType } from "@/lib/domain";
import { ApprovalValidationError } from "./errors";

/**
 * Lecture de la file « À valider » pour le tableau de bord.
 * Données minimales : prénom seul et clé du service de la demande concernée (jamais le
 * téléphone ni l'adresse) ; l'aperçu (`preview`) est celui enregistré par l'agent.
 */

export type ApprovalListItem = {
  id: string;
  type: ApprovalType;
  status: ApprovalStatus;
  summary: string;
  /** Aperçu enregistré à la création (ex. message : canal, objet, texte, destinataire masqué). */
  preview: Record<string, unknown>;
  /** Clé d'agent ou identifiant d'utilisateur à l'origine de la proposition. */
  proposedBy: string;
  createdAt: Date;
  decidedAt: Date | null;
  comment: string | null;
  leadId: string | null;
  /** Prénom du contact de la demande concernée. */
  leadFirstName: string | null;
  /** Nom de l'entreprise (contact professionnel sans prénom : prospect de la veille). */
  leadCompanyName: string | null;
  /** Clé du catalogue des services (`SERVICES`) de la demande concernée. */
  leadService: string | null;
  objectType: string;
  objectId: string;
};

export type ApprovalListFilter = {
  status?: ApprovalStatus;
  type?: ApprovalType;
  /** Nombre maximal de lignes (défaut 100, plafond 500). */
  limit?: number;
};

export const APPROVAL_LIST_DEFAULT_LIMIT = 100;
export const APPROVAL_LIST_MAX_LIMIT = 500;

const FilterSchema = z.object({
  status: z.enum(APPROVAL_STATUSES, { error: "Statut de validation inconnu." }).optional(),
  type: z.enum(APPROVAL_TYPES, { error: "Type de validation inconnu." }).optional(),
  limit: z
    .number({ error: "Limite invalide." })
    .int("Limite invalide : nombre entier attendu.")
    .min(1, "Limite invalide : 1 au minimum.")
    .max(APPROVAL_LIST_MAX_LIMIT, `Limite invalide : ${APPROVAL_LIST_MAX_LIMIT} au maximum.`)
    .optional(),
});

/** Demandes de validation, de la plus récente à la plus ancienne. */
export async function listApprovals(db: DbOrTx, filter: ApprovalListFilter = {}): Promise<ApprovalListItem[]> {
  const parsed = FilterSchema.safeParse(filter);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => issue.message);
    throw new ApprovalValidationError(issues[0] ?? "Filtre invalide.", issues);
  }
  const f = parsed.data;
  const where: SQL[] = [];
  if (f.status) where.push(eq(approvals.status, f.status));
  if (f.type) where.push(eq(approvals.type, f.type));

  return db
    .select({
      id: approvals.id,
      type: approvals.type,
      status: approvals.status,
      summary: approvals.summary,
      preview: approvals.preview,
      proposedBy: approvals.proposedBy,
      createdAt: approvals.createdAt,
      decidedAt: approvals.decidedAt,
      comment: approvals.comment,
      leadId: approvals.leadId,
      leadFirstName: contacts.firstName,
      leadCompanyName: contacts.companyName,
      leadService: leads.service,
      objectType: approvals.objectType,
      objectId: approvals.objectId,
    })
    .from(approvals)
    .leftJoin(leads, eq(leads.id, approvals.leadId))
    .leftJoin(contacts, eq(contacts.id, leads.contactId))
    .where(and(...where))
    .orderBy(desc(approvals.createdAt), desc(approvals.id))
    .limit(f.limit ?? APPROVAL_LIST_DEFAULT_LIMIT);
}

/** Nombre de demandes en attente (pastille du menu « À valider »). */
export async function countPendingApprovals(db: DbOrTx): Promise<number> {
  const [row] = await db.select({ value: count() }).from(approvals).where(eq(approvals.status, "en_attente"));
  return row?.value ?? 0;
}
