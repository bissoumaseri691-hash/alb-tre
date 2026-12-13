import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { approvals, messages, users, type Approval } from "@/db/schema";
import type { Db, DbOrTx } from "@/db/types";
import { recordLeadEvent } from "@/lib/crm";
import { isMessageApprovalType } from "@/lib/domain";
import { ApprovalAlreadyDecidedError, ApprovalNotFoundError, ApprovalValidationError } from "./errors";

/**
 * Décision humaine dans la file « À valider » (SPEC « Humain dans la boucle »).
 *
 * `decideApproval` ENREGISTRE la décision, rien d'autre :
 * - elle n'envoie rien (l'envoi est fait ensuite par `processApprovalDecision`, lancé par
 *   l'événement Inngest `validation/decision`) ;
 * - elle ne contrôle pas le rôle : l'action serveur appelante vérifie le droit
 *   `approvals:decide` avant de l'appeler.
 */

export const APPROVAL_DECISIONS = ["valide", "modifie", "refuse"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

export type DecideApprovalInput = {
  approvalId: string;
  decision: ApprovalDecision;
  /** Motif ou remarque ; obligatoire pour un refus. */
  comment?: string | null;
  /** Texte corrigé ; obligatoire pour « modifie ». */
  editedContent?: string | null;
  /** Objet corrigé (emails uniquement). */
  editedSubject?: string | null;
  /** Personne qui décide (`users.id`). */
  userId: string;
};

export type DecideApprovalOptions = {
  /** Horloge injectable (tests) ; par défaut, l'heure courante. */
  now?: Date;
};

/** Type de l'événement écrit dans l'historique de la demande (`lead_events.type`). */
export const APPROVAL_DECISION_EVENT_TYPE = "validation_decision";

export const APPROVAL_COMMENT_MAX_LENGTH = 2_000;
export const APPROVAL_CONTENT_MAX_LENGTH = 10_000;
export const APPROVAL_SUBJECT_MAX_LENGTH = 200;

const DecideSchema = z.object({
  approvalId: z.string({ error: "Identifiant de validation manquant." }),
  decision: z.enum(APPROVAL_DECISIONS, { error: "Décision inconnue : valider, modifier ou refuser." }),
  comment: z
    .string({ error: "Commentaire invalide." })
    .max(APPROVAL_COMMENT_MAX_LENGTH, "Commentaire trop long (2 000 caractères au plus).")
    .nullish(),
  editedContent: z
    .string({ error: "Texte modifié invalide." })
    .max(APPROVAL_CONTENT_MAX_LENGTH, "Texte modifié trop long (10 000 caractères au plus).")
    .nullish(),
  editedSubject: z
    .string({ error: "Objet modifié invalide." })
    .max(APPROVAL_SUBJECT_MAX_LENGTH, "Objet trop long (200 caractères au plus).")
    .nullish(),
  userId: z.string({ error: "Utilisateur manquant." }),
});

/** Format d'un identifiant uuid Postgres (évite une erreur SQL sur un identifiant mal formé). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Texte sur une ligne : espaces superflus retirés, vide → null. */
function cleanLine(value: string | null | undefined): string | null {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  return text === "" ? null : text;
}

/** Texte sur plusieurs lignes : fins de ligne normalisées, vide → null (les sauts de ligne sont gardés). */
function cleanBlock(value: string | null | undefined): string | null {
  const text = (value ?? "").replace(/\r\n?/g, "\n").trim();
  return text === "" ? null : text;
}

/**
 * Écrit le texte corrigé dans le message en attente (et l'objet, pour un email).
 * La mention « Assistant automatique de … » et le pied de page de désinscription sont
 * réimposés à l'envoi par `sendApprovedMessage`, même si la personne les a retirés.
 */
async function applyMessageEdit(
  tx: DbOrTx,
  approval: Approval,
  content: string,
  subject: string | null,
  now: Date,
): Promise<{ subjectApplied: boolean }> {
  if (approval.objectType !== "message" || !isUuid(approval.objectId)) {
    throw new ApprovalValidationError("Cette validation n'est rattachée à aucun message : modification impossible.");
  }
  const [message] = await tx
    .select({ id: messages.id, channel: messages.channel, status: messages.status, approvalId: messages.approvalId })
    .from(messages)
    .where(eq(messages.id, approval.objectId))
    .limit(1)
    .for("update");
  if (!message || (message.approvalId !== null && message.approvalId !== approval.id)) {
    throw new ApprovalValidationError("Le message à valider est introuvable : modification impossible.");
  }
  if (message.status !== "en_attente_validation") {
    throw new ApprovalValidationError("Ce message n'est plus en attente de validation : il ne peut plus être modifié.");
  }
  const subjectApplied = message.channel === "email" && subject !== null;
  await tx
    .update(messages)
    .set({ content, ...(subjectApplied ? { subject } : {}), updatedAt: now })
    .where(and(eq(messages.id, message.id), eq(messages.status, "en_attente_validation")));
  return { subjectApplied };
}

/**
 * Tranche une demande de validation.
 *
 * - Atomique : la ligne est verrouillée puis mise à jour sous condition `status = 'en_attente'` ;
 *   de deux décisions simultanées, une seule passe, l'autre reçoit `ApprovalAlreadyDecidedError`.
 * - `refuse` : commentaire (motif) obligatoire.
 * - `modifie` : `editedContent` obligatoire ; pour une validation de type `message`, le texte du
 *   message en attente est remplacé (et son objet si `editedSubject` est fourni, emails seulement).
 *   La proposition d'origine reste dans `preview` ; la version retenue y est ajoutée sous
 *   `editedContent` / `editedSubject`.
 * - `valide` : `editedContent` et `editedSubject` sont ignorés.
 * - `decidedBy`, `decidedAt` et `comment` sont renseignés ; un événement `validation_decision`
 *   est écrit dans l'historique de la demande quand la validation en concerne une.
 *
 * Tout est fait dans une seule transaction : si une règle échoue, rien n'est écrit.
 */
export async function decideApproval(
  db: Db,
  input: DecideApprovalInput,
  options: DecideApprovalOptions = {},
): Promise<Approval> {
  const parsed = DecideSchema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => issue.message);
    throw new ApprovalValidationError(issues[0] ?? "Décision invalide.", issues);
  }
  const data = parsed.data;
  if (!isUuid(data.approvalId)) throw new ApprovalNotFoundError(data.approvalId);
  if (!isUuid(data.userId)) {
    throw new ApprovalValidationError("Utilisateur invalide : la décision ne peut pas être enregistrée.");
  }

  const comment = cleanBlock(data.comment);
  const editedContent = data.decision === "modifie" ? cleanBlock(data.editedContent) : null;
  const editedSubject = data.decision === "modifie" ? cleanLine(data.editedSubject) : null;
  if (data.decision === "refuse" && !comment) {
    throw new ApprovalValidationError("Un motif est obligatoire pour refuser.");
  }
  if (data.decision === "modifie" && !editedContent) {
    throw new ApprovalValidationError("Le texte modifié est obligatoire pour valider avec modification.");
  }

  const now = options.now ?? new Date();

  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(approvals).where(eq(approvals.id, data.approvalId)).limit(1).for("update");
    if (!current) throw new ApprovalNotFoundError(data.approvalId);
    if (current.status !== "en_attente") throw new ApprovalAlreadyDecidedError(current.id, current.status);
    // Un devis se valide sur sa propre page (lignes, écart, numérotation) : jamais par la décision
    // générique, qui laisserait le devis et la demande dans leur état.
    if (current.type === "devis") {
      throw new ApprovalValidationError("Un devis se valide depuis sa page de validation (bouton « Ouvrir »), pas par la décision générique.");
    }

    // `decided_by` référence `users` : on préfère une erreur lisible à une violation de clé étrangère.
    const [decider] = await tx.select({ id: users.id }).from(users).where(eq(users.id, data.userId)).limit(1);
    if (!decider) {
      throw new ApprovalValidationError("Utilisateur inconnu : la décision ne peut pas être enregistrée.");
    }

    // Version retenue par la personne, gardée à côté de la proposition d'origine.
    const edit: Record<string, string> = {};
    if (data.decision === "modifie" && editedContent) {
      edit.editedContent = editedContent;
      if (isMessageApprovalType(current.type)) {
        const { subjectApplied } = await applyMessageEdit(tx, current, editedContent, editedSubject, now);
        if (subjectApplied && editedSubject) edit.editedSubject = editedSubject;
      } else if (editedSubject) {
        edit.editedSubject = editedSubject;
      }
    }

    const [decided] = await tx
      .update(approvals)
      .set({
        status: data.decision,
        decidedBy: data.userId,
        decidedAt: now,
        comment,
        updatedAt: now,
        ...(Object.keys(edit).length > 0
          ? { preview: sql`${approvals.preview} || ${JSON.stringify(edit)}::jsonb` }
          : {}),
      })
      .where(and(eq(approvals.id, current.id), eq(approvals.status, "en_attente")))
      .returning();
    if (!decided) {
      // Impossible sous verrou ; garde-fou si la ligne a changé malgré tout.
      throw new ApprovalAlreadyDecidedError(current.id, current.status);
    }

    if (decided.leadId) {
      await recordLeadEvent(tx, {
        leadId: decided.leadId,
        type: APPROVAL_DECISION_EVENT_TYPE,
        // Identifiants, décision et motif : jamais le contenu du message ni de coordonnées.
        data: {
          approvalId: decided.id,
          approvalType: decided.type,
          objectType: decided.objectType,
          objectId: decided.objectId,
          decision: data.decision,
          comment,
        },
        actorType: "humain",
        actorId: data.userId,
      });
    }
    return decided;
  });
}
