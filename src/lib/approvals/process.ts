import { eq } from "drizzle-orm";
import { approvals, messages } from "@/db/schema";
import type { Db } from "@/db/types";
import { isMessageApprovalType } from "@/lib/domain";
import { sendApprovedMessage, type MessagingDeps } from "@/lib/messaging";
import { isUuid } from "./decide";
import { ApprovalNotFoundError, ApprovalValidationError } from "./errors";

/**
 * Suite donnée à une décision de la file « À valider », exécutée par la fonction Inngest
 * déclenchée par `validation/decision`.
 *
 * Seules les validations de message sont traitées ici (`message` et `email_prospection`) ; les
 * autres types (devis, publicité, budget, réponse à un avis) ont leur propre suite et renvoient
 * `ignore`.
 *
 * Aucun envoi n'est fait ici directement : tout passe par `sendApprovedMessage`, qui revérifie
 * l'opposition (la personne a pu se désinscrire entre la proposition et la décision), respecte le
 * mode simulation, réimpose la mention « Assistant automatique de … » et garantit qu'un message
 * ne part jamais deux fois.
 */

export type ApprovalProcessingOutcome = "envoye" | "simule" | "bloque" | "refuse" | "ignore";

export type ApprovalProcessingResult = { outcome: ApprovalProcessingOutcome; messageId?: string };

export type ProcessApprovalDeps = { db: Db; messaging: MessagingDeps };

/**
 * L'envoi n'a pas abouti dans cet appel (autre exécution en cours, ou état inattendu). L'erreur
 * est levée pour que l'étape Inngest soit rejouée : un message validé ne reste jamais en file.
 */
export class ApprovalProcessingPendingError extends Error {
  constructor(
    readonly approvalId: string,
    readonly messageId: string,
    readonly messageStatus: string,
  ) {
    super(`Envoi du message validé non terminé (statut « ${messageStatus} ») : nouvelle tentative nécessaire.`);
    this.name = "ApprovalProcessingPendingError";
  }
}

/**
 * Applique la décision enregistrée par `decideApproval` :
 * - type `message`, `valide` ou `modifie` : envoi par `sendApprovedMessage` →
 *   `envoye`, `simule` (mode simulation) ou `bloque` (opposition, destinataire absent) ;
 * - type `message`, `refuse` (ou validation annulée) : le message passe en `bloque` /
 *   `validation_refusee`, rien n'est envoyé → `refuse` ;
 * - autre type, validation encore en attente, ou message supprimé entre-temps → `ignore`.
 *
 * Idempotent : rejouée, la fonction renvoie le même résultat sans renvoyer le message.
 * Un échec du fournisseur d'envoi remonte tel quel (`MessageSendError`) pour être rejoué.
 */
export async function processApprovalDecision(
  deps: ProcessApprovalDeps,
  approvalId: string,
): Promise<ApprovalProcessingResult> {
  if (!isUuid(approvalId)) throw new ApprovalNotFoundError(String(approvalId));
  const [approval] = await deps.db.select().from(approvals).where(eq(approvals.id, approvalId)).limit(1);
  if (!approval) throw new ApprovalNotFoundError(approvalId);

  if (!isMessageApprovalType(approval.type)) return { outcome: "ignore" };
  // Pas encore tranchée : rien à faire (l'événement est émis après la décision).
  if (approval.status === "en_attente") return { outcome: "ignore" };

  if (approval.objectType !== "message" || !isUuid(approval.objectId)) {
    throw new ApprovalValidationError("Validation de message sans message associé : traitement impossible.");
  }
  const messageId = approval.objectId;
  const [message] = await deps.db.select({ id: messages.id }).from(messages).where(eq(messages.id, messageId)).limit(1);
  // Message supprimé entre-temps (effacement du contact) : il n'y a plus rien à envoyer.
  if (!message) return { outcome: "ignore" };

  const sent = await sendApprovedMessage(deps.messaging, {
    messageId,
    // Traçabilité : la personne qui a décidé (compte supprimé depuis : mention neutre).
    approverId: approval.decidedBy ?? "inconnu",
  });

  if (approval.status === "refuse" || approval.status === "annule") return { outcome: "refuse", messageId };

  switch (sent.status) {
    case "envoye":
      return { outcome: "envoye", messageId };
    case "simule":
      return { outcome: "simule", messageId };
    case "bloque":
      return { outcome: "bloque", messageId };
    default:
      throw new ApprovalProcessingPendingError(approval.id, messageId, sent.status);
  }
}
