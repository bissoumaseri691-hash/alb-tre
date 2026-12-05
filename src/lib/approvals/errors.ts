import type { ApprovalStatus } from "@/lib/domain";

/** Libellés des statuts d'une demande de validation (messages d'erreur, interface). */
export const APPROVAL_STATUS_LABELS: Record<ApprovalStatus, string> = {
  en_attente: "En attente",
  valide: "Validée",
  modifie: "Validée après modification",
  refuse: "Refusée",
  annule: "Annulée",
};

/** Demande de validation introuvable (identifiant inconnu ou mal formé). */
export class ApprovalNotFoundError extends Error {
  constructor(readonly approvalId: string) {
    super("Demande de validation introuvable.");
    this.name = "ApprovalNotFoundError";
  }
}

/** La demande n'est plus en attente : elle a déjà été tranchée (ou annulée). */
export class ApprovalAlreadyDecidedError extends Error {
  constructor(
    readonly approvalId: string,
    readonly status: ApprovalStatus,
  ) {
    super(`Cette demande de validation a déjà été traitée (${APPROVAL_STATUS_LABELS[status].toLowerCase()}).`);
    this.name = "ApprovalAlreadyDecidedError";
  }
}

/** Décision refusée par les règles de la file de validation (message affichable tel quel). */
export class ApprovalValidationError extends Error {
  constructor(
    message: string,
    readonly issues: string[] = [],
  ) {
    super(message);
    this.name = "ApprovalValidationError";
  }
}
