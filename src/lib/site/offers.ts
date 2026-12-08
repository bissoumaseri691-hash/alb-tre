/**
 * Offre de bienvenue annoncée sur le site (réglage `offreBienvenue`, celui qu'applique le moteur de
 * prix) : le visiteur venu d'une publicité retrouve la même promesse. Taux, dates, lieux et libellé
 * viennent des réglages ; rien n'est écrit ici. Fonction PURE (testée).
 */
import { WINDOW_PLACE_LABELS } from "@/lib/domain";
import { formatPercent } from "@/lib/pricing/money";
import type { WelcomeOfferSettings } from "@/lib/pricing/welcome";

export type SiteWelcomeOffer = {
  /** Libellé de l'offre (« Offre de bienvenue, 1re intervention »). */
  label: string;
  /** « −20 % ». */
  discountLabel: string;
  /** Lieux concernés, en minuscules (« maison »). */
  places: string[];
};

/** L'offre à annoncer à la date civile `today` (AAAA-MM-JJ, fuseau des réglages), sinon null. */
export function siteWelcomeOffer(offer: WelcomeOfferSettings, today: string): SiteWelcomeOffer | null {
  if (!offer.active || offer.remiseBp <= 0 || offer.lieux.length === 0) return null;
  // Dates AAAA-MM-JJ : l'ordre alphabétique est l'ordre chronologique.
  if (offer.du && today < offer.du) return null;
  if (offer.au && today > offer.au) return null;
  return {
    label: offer.libelle.trim() || "Offre de bienvenue",
    discountLabel: `−${formatPercent(offer.remiseBp)}`,
    places: offer.lieux.map((place) => WINDOW_PLACE_LABELS[place].toLocaleLowerCase("fr-FR")),
  };
}
