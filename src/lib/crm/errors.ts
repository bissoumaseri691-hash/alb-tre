import type { LeadStatus } from "@/lib/domain";

/** Demande introuvable (identifiant inconnu ou mal formé). */
export class LeadNotFoundError extends Error {
  constructor(readonly leadId: string) {
    super("Demande introuvable.");
    this.name = "LeadNotFoundError";
  }
}

/** Contact introuvable (identifiant inconnu ou mal formé). */
export class ContactNotFoundError extends Error {
  constructor(readonly contactId: string) {
    super("Contact introuvable.");
    this.name = "ContactNotFoundError";
  }
}

/** Changement de statut refusé (transition interdite ou motif obligatoire manquant). */
export class InvalidTransitionError extends Error {
  constructor(
    message: string,
    readonly from: LeadStatus | null = null,
    readonly to: LeadStatus | null = null,
  ) {
    super(message);
    this.name = "InvalidTransitionError";
  }
}

/** Données refusées par la validation (formulaire, adaptateur de source…). */
export class CrmValidationError extends Error {
  constructor(
    message: string,
    readonly issues: string[] = [],
  ) {
    super(message);
    this.name = "CrmValidationError";
  }
}
