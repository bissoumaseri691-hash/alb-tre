/**
 * Textes du rapport des écarts de prix (purs, testés) : pourcentages signés et phrases des
 * propositions. Aucun montant : seulement des pourcentages calculés par le code.
 */
import { formatPercent, serviceLabel } from "./format";
import type { GridProposal } from "./price-gaps";

/** Points de base signés → « +12,5 % », « −3 % », « 0 % ». */
export function signedPercent(bp: number): string {
  const sign = bp > 0 ? "+" : bp < 0 ? "−" : "";
  // Une décimale seulement quand elle sert : « 8 % », « 12,5 % ».
  return `${sign}${formatPercent(Math.abs(bp) / 10_000, bp % 100 === 0 ? 0 : 1)}`;
}

export function proposalText(p: GridProposal): string {
  if (p.kind === "pertes_prix") {
    return `Le prix est le motif de ${p.priceLosses} pertes sur ${p.lost} : comparez votre grille aux prix pratiqués autour de vous.`;
  }
  const verb = p.direction === "hausse" ? "relever" : "baisser";
  return `« ${serviceLabel(p.service)} » : ${p.sameDirection} devis sur ${p.count} modifiés à la ${p.direction} (écart médian ${signedPercent(p.medianDeviationBp)}). Envisagez de ${verb} les prix de ce service d'environ ${formatPercent(Math.abs(p.medianDeviationBp) / 10_000)}.`;
}
