/**
 * Calculs purs d'une modification de devis (aussi utilisés dans le navigateur par l'éditeur de
 * lignes) : centimes entiers, points de base. Aucune dépendance serveur.
 */
import { applyBp } from "@/lib/pricing/money";

/** Écart (en points de base) au-delà duquel un motif est obligatoire : 10 %. */
export const MODIFICATION_REASON_THRESHOLD_BP = 1_000;

/** Écart entre montant final et montant calculé, en points de base (100 % = 10 000). */
export function deviationBp(computedHtCents: number, finalHtCents: number): number {
  if (computedHtCents <= 0) return finalHtCents === computedHtCents ? 0 : 10_000;
  return Math.round((Math.abs(finalHtCents - computedHtCents) * 10_000) / computedHtCents);
}

/** Totaux d'un devis modifié : somme des lignes, TVA au taux du devis (null = franchise). */
export function totalsFromLines(lines: ReadonlyArray<{ amountCents: number }>, vatRateBp: number | null) {
  const totalHtCents = lines.reduce((sum, l) => sum + l.amountCents, 0);
  const vatCents = vatRateBp === null ? 0 : applyBp(totalHtCents, vatRateBp);
  return { totalHtCents, vatCents, totalTtcCents: totalHtCents + vatCents };
}
