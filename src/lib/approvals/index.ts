/**
 * lib/approvals — file de validation humaine (« À valider »).
 *
 * Parcours d'une validation de message :
 * 1. `sendTemplatedMessage` (lib/messaging) met le message en `en_attente_validation` et crée la
 *    demande de validation (`approvals`, statut `en_attente`) quand le modèle n'est pas pré-approuvé ;
 * 2. le tableau de bord liste la file (`listApprovals`, `countPendingApprovals`) ;
 * 3. l'action serveur vérifie le droit `approvals:decide`, appelle `decideApproval`, puis émet
 *    `inngest.send(approvalDecided.create({ approvalId }, { id: "validation-" + approvalId }))` ;
 * 4. la fonction Inngest appelle `processApprovalDecision`, qui envoie (ou bloque) le message.
 *
 * Toutes les fonctions reçoivent la base en paramètre ; `processApprovalDecision` reçoit aussi les
 * dépendances d'envoi (`MessagingDeps`) : aucun appel réseau dans les tests.
 */
export {
  APPROVAL_COMMENT_MAX_LENGTH,
  APPROVAL_CONTENT_MAX_LENGTH,
  APPROVAL_DECISION_EVENT_TYPE,
  APPROVAL_DECISIONS,
  APPROVAL_SUBJECT_MAX_LENGTH,
  decideApproval,
  type ApprovalDecision,
  type DecideApprovalInput,
  type DecideApprovalOptions,
} from "./decide";
export {
  APPROVAL_STATUS_LABELS,
  ApprovalAlreadyDecidedError,
  ApprovalNotFoundError,
  ApprovalValidationError,
} from "./errors";
export {
  APPROVAL_LIST_DEFAULT_LIMIT,
  APPROVAL_LIST_MAX_LIMIT,
  countPendingApprovals,
  listApprovals,
  type ApprovalListFilter,
  type ApprovalListItem,
} from "./list";
export {
  ApprovalProcessingPendingError,
  processApprovalDecision,
  type ApprovalProcessingOutcome,
  type ApprovalProcessingResult,
  type ProcessApprovalDeps,
} from "./process";
