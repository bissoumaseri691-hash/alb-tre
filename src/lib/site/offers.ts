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
  /** Début du libellé, avant la première virgule (« Offre de bienvenue »). */
  title: string;
  /** Suite du libellé (« 1re intervention ») ; null si le libellé n'a pas de virgule. */
  detail: string | null;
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
  const label = offer.libelle.trim() || "Offre de bienvenue";
  const comma = label.indexOf(",");
  const detail = comma > 0 ? label.slice(comma + 1).trim() : "";
  return {
    label,
    title: comma > 0 ? label.slice(0, comma).trim() : label,
    detail: detail === "" ? null : detail,
    discountLabel: `−${formatPercent(offer.remiseBp)}`,
    places: offer.lieux.map((place) => WINDOW_PLACE_LABELS[place].toLocaleLowerCase("fr-FR")),
  };
}
