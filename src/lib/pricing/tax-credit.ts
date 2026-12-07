/**
 * Crédit d'impôt « services à la personne » (art. 199 sexdecies du CGI) : 50 % des sommes
 * versées par un particulier. Taux légal (pas un réglage de la société) ; les plafonds annuels
 * du foyer ne sont pas appliqués ici (le site et le devis disent « dans la limite des plafonds »).
 */
import { applyBp } from "./money";

export const TAX_CREDIT_RATE_BP = 5000;

/** Part remboursée ou déduite de l'impôt, en centimes. */
export function taxCreditCents(ttcCents: number): number {
  return applyBp(ttcCents, TAX_CREDIT_RATE_BP);
}

/** Ce qui reste à la charge du particulier après le crédit d'impôt, en centimes. */
export function afterTaxCreditCents(ttcCents: number): number {
  return ttcCents - taxCreditCents(ttcCents);
}
