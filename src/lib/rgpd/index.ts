/**
 * Droits RGPD d'un contact (SPEC « Conformité » : droits d'accès et de suppression, « export et
 * suppression d'un contact en un clic »). Réservé au propriétaire (`contacts:rgpd`).
 *
 * - `exportContactData(db, contactId)` : copie de tout ce que la base garde sur la personne
 *   (contact, demandes, historique, messages, devis, interventions), objet JSON pur.
 * - `deleteContactData(db, contactId)` : efface le contact et tout ce qui le concerne, dans une
 *   transaction ; renvoie les chemins des fichiers à retirer du stockage.
 * - `eraseContact(deps, actor, input)` : l'action complète (droit, confirmation « SUPPRIMER »,
 *   photos retirées du stockage AVANT la base, puis base).
 *
 * Ce qui est effacé : contacts, leads, lead_events, messages (du contact ou de ses demandes),
 * approvals liées (elles contiennent le texte des messages), agent_runs de ses demandes (ils
 * contiennent le texte de la demande ; la colonne `lead_id` n'est pas en cascade), quotes, jobs,
 * capi_events. Ce qui est GARDÉ : `opt_outs` (empreintes HMAC, sans donnée lisible) — une
 * personne qui s'est opposée reste protégée de tout envoi même après l'effacement.
 */
import { and, asc, eq, inArray, or } from "drizzle-orm";
import {
  appointments,
  agentRuns,
  approvals,
  contacts,
  jobs,
  leadEvents,
  leads,
  messages,
  quotes,
} from "@/db/schema";
import type { Db, DbOrTx } from "@/db/types";
import { can } from "@/lib/auth/roles";
import type { CurrentUser } from "@/lib/auth/types";

// ---------------------------------------------------------------------------
// Export (droit d'accès et portabilité)
// ---------------------------------------------------------------------------

export const RGPD_EXPORT_FORMAT = "export-rgpd-contact";
export const RGPD_EXPORT_VERSION = 1;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

export type ContactDataExport = {
  format: typeof RGPD_EXPORT_FORMAT;
  version: typeof RGPD_EXPORT_VERSION;
  /** Date de l'export (ISO 8601). */
  exportedAt: string;
  contact: JsonObject;
  demandes: Array<{
    demande: JsonObject;
    historique: JsonObject[];
    devis: JsonObject[];
    interventions: JsonObject[];
    /** Rendez-vous de l'agenda (sans l'identifiant interne de l'employé). */
    rendezVous: JsonObject[];
  }>;
  /** Messages reçus et envoyés (du contact ou de ses demandes), du plus ancien au plus récent. */
  messages: JsonObject[];
};

/** Copie JSON pure (dates en ISO 8601) : ce qui sera réellement téléchargé. */
function toJson(value: object): JsonObject {
  return JSON.parse(JSON.stringify(value)) as JsonObject;
}

/** Historique sans l'identifiant interne de l'employé (seul le type d'auteur est utile à la personne). */
function eventForExport(event: typeof leadEvents.$inferSelect): JsonObject {
  const { actorId, ...rest } = event;
  return toJson({ ...rest, actorId: event.actorType === "humain" ? null : actorId });
}

/**
 * Tout ce que la base garde sur un contact, ou `null` s'il n'existe pas. Les photos sont listées
 * par leur chemin dans le stockage (les fichiers se téléchargent depuis la fiche).
 */
export async function exportContactData(db: DbOrTx, contactId: string, now: Date = new Date()): Promise<ContactDataExport | null> {
  const [contact] = await db.select().from(contacts).where(eq(contacts.id, contactId)).limit(1);
  if (!contact) return null;
  const leadRows = await db.select().from(leads).where(eq(leads.contactId, contactId)).orderBy(asc(leads.receivedAt));
  const leadIds = leadRows.map((l) => l.id);

  const appointmentRows = leadIds.length
    ? await db.select().from(appointments).where(inArray(appointments.leadId, leadIds)).orderBy(asc(appointments.startsAt))
    : [];
  const [events, quoteRows, jobRows, messageRows] = leadIds.length
    ? await Promise.all([
        db.select().from(leadEvents).where(inArray(leadEvents.leadId, leadIds)).orderBy(asc(leadEvents.createdAt)),
        db.select().from(quotes).where(inArray(quotes.leadId, leadIds)).orderBy(asc(quotes.version)),
        db.select().from(jobs).where(inArray(jobs.leadId, leadIds)).orderBy(asc(jobs.createdAt)),
        db
          .select()
          .from(messages)
          .where(or(eq(messages.contactId, contactId), inArray(messages.leadId, leadIds)))
          .orderBy(asc(messages.createdAt)),
      ])
    : [[], [], [], await db.select().from(messages).where(eq(messages.contactId, contactId)).orderBy(asc(messages.createdAt))];

  return {
    format: RGPD_EXPORT_FORMAT,
    version: RGPD_EXPORT_VERSION,
    exportedAt: now.toISOString(),
    contact: toJson(contact),
    demandes: leadRows.map((lead) => ({
      demande: toJson(lead),
      historique: events.filter((e) => e.leadId === lead.id).map(eventForExport),
      devis: quoteRows.filter((q) => q.leadId === lead.id).map(toJson),
      interventions: jobRows.filter((j) => j.leadId === lead.id).map(toJson),
      rendezVous: appointmentRows
        .filter((a) => a.leadId === lead.id)
        .map((a) => toJson({ ...a, assigneeId: null, createdBy: null })),
    })),
    messages: messageRows.map(toJson),
  };
}

/** Nom du fichier téléchargé : sans nom ni email (il peut traîner dans un dossier de téléchargements). */
export function exportFileName(contactId: string, now: Date): string {
  return `export-rgpd-${now.toISOString().slice(0, 10)}-${contactId.slice(0, 8)}.json`;
}

// ---------------------------------------------------------------------------
// Inventaire (aperçu avant suppression)
// ---------------------------------------------------------------------------

export type ContactDataSummary = {
  leads: number;
  messages: number;
  quotes: number;
  jobs: number;
  photos: number;
};

export type Inventory = {
  leadIds: string[];
  messageIds: string[];
  quoteIds: string[];
  jobs: number;
  /** Photos des demandes et des interventions (bucket des photos). */
  photoPaths: string[];
  /** PDF des devis (phase 2 : leur stockage n'existe pas encore). */
  documentPaths: string[];
};

export async function inventory(db: DbOrTx, contactId: string): Promise<Inventory> {
  const leadRows = await db.select({ id: leads.id, photos: leads.photos }).from(leads).where(eq(leads.contactId, contactId));
  const leadIds = leadRows.map((l) => l.id);
  const [messageRows, quoteRows, jobRows] = await Promise.all([
    db
      .select({ id: messages.id })
      .from(messages)
      .where(leadIds.length ? or(eq(messages.contactId, contactId), inArray(messages.leadId, leadIds)) : eq(messages.contactId, contactId)),
    leadIds.length ? db.select({ id: quotes.id, pdfPath: quotes.pdfPath }).from(quotes).where(inArray(quotes.leadId, leadIds)) : [],
    leadIds.length
      ? db.select({ before: jobs.photosBefore, after: jobs.photosAfter }).from(jobs).where(inArray(jobs.leadId, leadIds))
      : [],
  ]);
  const photoPaths = [...new Set([...leadRows.flatMap((l) => l.photos), ...jobRows.flatMap((j) => [...j.before, ...j.after])])];
  return {
    leadIds,
    messageIds: messageRows.map((m) => m.id),
    quoteIds: quoteRows.map((q) => q.id),
    jobs: jobRows.length,
    photoPaths,
    documentPaths: quoteRows.flatMap((q) => (q.pdfPath ? [q.pdfPath] : [])),
  };
}

/** Ce que la suppression effacera (affiché dans la fenêtre de confirmation). */
export async function summarizeContactData(db: DbOrTx, contactId: string): Promise<ContactDataSummary> {
  const inv = await inventory(db, contactId);
  return {
    leads: inv.leadIds.length,
    messages: inv.messageIds.length,
    quotes: inv.quoteIds.length,
    jobs: inv.jobs,
    photos: inv.photoPaths.length,
  };
}

// ---------------------------------------------------------------------------
// Suppression (droit à l'effacement)
// ---------------------------------------------------------------------------

export type ContactDeletion = {
  contactId: string;
  leadIds: string[];
  deleted: { leads: number; events: number; messages: number; approvals: number; agentRuns: number; quotes: number; jobs: number };
  /** Photos à retirer du stockage (chemins sans donnée personnelle). */
  photoPaths: string[];
  /** PDF de devis à retirer de leur stockage (phase 2). */
  documentPaths: string[];
};

/**
 * Efface le contact et tout ce qui le concerne, dans UNE transaction (contact verrouillé).
 * `null` si le contact n'existe pas (déjà effacé : la fonction est rejouable).
 * Ne touche pas au stockage : renvoie les chemins à retirer.
 */
export async function deleteContactData(db: Db, contactId: string): Promise<ContactDeletion | null> {
  return db.transaction(async (tx) => {
    const [locked] = await tx.select({ id: contacts.id }).from(contacts).where(eq(contacts.id, contactId)).for("update");
    if (!locked) return null;
    const inv = await inventory(tx, contactId);
    const { leadIds, messageIds, quoteIds } = inv;

    // Lignes qui ne partiraient pas avec la cascade (lien `set null` ou lien par identifiant texte).
    const runs = leadIds.length
      ? await tx.delete(agentRuns).where(inArray(agentRuns.leadId, leadIds)).returning({ id: agentRuns.id })
      : [];
    const linkedApprovals = [
      ...(leadIds.length ? [inArray(approvals.leadId, leadIds)] : []),
      ...(messageIds.length ? [and(eq(approvals.objectType, "message"), inArray(approvals.objectId, messageIds))] : []),
      ...(quoteIds.length ? [and(eq(approvals.objectType, "quote"), inArray(approvals.objectId, quoteIds))] : []),
    ];
    const approvalRows = linkedApprovals.length
      ? await tx.delete(approvals).where(or(...linkedApprovals)).returning({ id: approvals.id })
      : [];
    const messageRows = messageIds.length
      ? await tx.delete(messages).where(inArray(messages.id, messageIds)).returning({ id: messages.id })
      : [];
    const eventCount = leadIds.length
      ? (await tx.delete(leadEvents).where(inArray(leadEvents.leadId, leadIds)).returning({ id: leadEvents.id })).length
      : 0;
    // Une demande d'un AUTRE contact peut avoir été marquée doublon de l'une des siennes.
    if (leadIds.length) await tx.update(leads).set({ duplicateOfLeadId: null }).where(inArray(leads.duplicateOfLeadId, leadIds));

    // Le reste part en cascade avec le contact : leads, quotes, jobs, capi_events.
    await tx.delete(contacts).where(eq(contacts.id, contactId));

    return {
      contactId,
      leadIds,
      deleted: {
        leads: leadIds.length,
        events: eventCount,
        messages: messageRows.length,
        approvals: approvalRows.length,
        agentRuns: runs.length,
        quotes: quoteIds.length,
        jobs: inv.jobs,
      },
      photoPaths: inv.photoPaths,
      documentPaths: inv.documentPaths,
    };
  });
}

// ---------------------------------------------------------------------------
// Action complète (droit, confirmation, stockage puis base)
// ---------------------------------------------------------------------------

/** Mot à taper pour confirmer la suppression. */
export const DELETE_CONFIRMATION_WORD = "SUPPRIMER";

export type PhotoStorage = {
  /** Faux si le stockage n'est pas configuré (aucune photo n'a pu y être déposée). */
  configured: boolean;
  remove(paths: string[]): Promise<unknown>;
};

export type EraseDeps = {
  db: Db;
  storage: PhotoStorage;
  /** Signalement d'une anomalie (Sentry) : jamais de donnée personnelle dans le contexte. */
  report: (error: unknown, context: Record<string, unknown>) => void;
};

export type EraseResult =
  | { ok: true; deletion: ContactDeletion; warning: string | null }
  | { ok: false; error: string; field?: "confirm" };

export const ERASE_MESSAGES = {
  forbidden: "Seul le propriétaire peut supprimer les données d'un contact.",
  confirm: `Tapez ${DELETE_CONFIRMATION_WORD} en majuscules pour confirmer.`,
  notFound: "Ce contact n'existe plus.",
  storage: "Les photos n'ont pas pu être retirées du stockage : rien n'a été supprimé. Réessayez dans un instant.",
  storageMissing:
    "Le stockage des photos n'est pas configuré : les photos de ce contact n'ont pas pu être retirées. L'anomalie est signalée pour un nettoyage manuel.",
  storageLeftover:
    "Des photos ajoutées pendant la suppression n'ont pas pu être retirées du stockage. L'anomalie est signalée pour un nettoyage manuel.",
} as const;

/**
 * Suppression complète des données d'un contact, dans cet ordre :
 * 1. droit `contacts:rgpd` et confirmation exacte « SUPPRIMER » ;
 * 2. photos retirées du stockage — un échec arrête TOUT (rien n'est effacé, on peut réessayer) :
 *    mieux vaut une demande sans ses photos qu'une photo orpheline d'une personne effacée ;
 * 3. base effacée en une transaction ;
 * 4. photos ajoutées entre-temps (complément envoyé pendant l'opération) retirées au mieux.
 * Stockage non configuré : la base est effacée et l'anomalie signalée (chemins seulement).
 */
export async function eraseContact(
  deps: EraseDeps,
  actor: Pick<CurrentUser, "id" | "role">,
  input: { contactId: string; confirm: unknown },
): Promise<EraseResult> {
  if (!can(actor, "contacts:rgpd")) return { ok: false, error: ERASE_MESSAGES.forbidden };
  if (typeof input.confirm !== "string" || input.confirm.trim() !== DELETE_CONFIRMATION_WORD) {
    return { ok: false, error: ERASE_MESSAGES.confirm, field: "confirm" };
  }
  return eraseContactData(deps, input.contactId);
}

/**
 * Stockage puis base, sans contrôle de droit : appelé par `eraseContact` (après le droit et la
 * confirmation) et par la purge automatique (`./purge`).
 */
export async function eraseContactData(deps: EraseDeps, contactId: string): Promise<EraseResult> {
  const before = await inventory(deps.db, contactId);
  if (deps.storage.configured && before.photoPaths.length > 0) {
    try {
      await deps.storage.remove(before.photoPaths);
    } catch (err) {
      deps.report(err, { source: "rgpd.suppression.photos", contactId });
      return { ok: false, error: ERASE_MESSAGES.storage };
    }
  }

  const deletion = await deleteContactData(deps.db, contactId);
  if (!deletion) return { ok: false, error: ERASE_MESSAGES.notFound };

  let warning: string | null = null;
  if (!deps.storage.configured && deletion.photoPaths.length > 0) {
    deps.report(new Error("Effacement RGPD : photos restées dans un stockage non configuré"), {
      source: "rgpd.suppression.photos",
      contactId: deletion.contactId,
      photoPaths: deletion.photoPaths,
    });
    warning = ERASE_MESSAGES.storageMissing;
  } else {
    const added = deletion.photoPaths.filter((p) => !before.photoPaths.includes(p));
    if (added.length > 0) {
      try {
        await deps.storage.remove(added);
      } catch (err) {
        deps.report(err, { source: "rgpd.suppression.photos", contactId: deletion.contactId, photoPaths: added });
        warning = ERASE_MESSAGES.storageLeftover;
      }
    }
  }
  if (deletion.documentPaths.length > 0) {
    // Phase 2 : le stockage des PDF de devis n'existe pas encore ; à brancher ici.
    deps.report(new Error("Effacement RGPD : PDF de devis à retirer du stockage"), {
      source: "rgpd.suppression.devis",
      contactId: deletion.contactId,
      documentPaths: deletion.documentPaths,
    });
  }
  return { ok: true, deletion, warning };
}
