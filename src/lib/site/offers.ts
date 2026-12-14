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

/** Crédit d'impôt annoncé sur le site (réglage `devis`), ou null s'il n'est pas activé avec son numéro. */
export type SiteTaxCredit = {
  /** Numéro de déclaration « services à la personne ». */
  declaration: string;
  /** Coopérative qui porte la déclaration et facture les particuliers ; null : déclaration en propre. */
  cooperative: string | null;
  /** Page de la coopérative sur l'avance immédiate (https seulement), sinon null. */
  cooperativeUrl: string | null;
  /** Avance immédiate de l'Urssaf proposée : le client ne règle que ce qui reste à sa charge. */
  advance: boolean;
};

export function siteTaxCredit(devis: {
  sapActif: boolean;
  sapNumeroDeclaration: string;
  sapCooperative: string;
  sapCooperativeLien?: string;
  sapAvanceImmediate: boolean;
}): SiteTaxCredit | null {
  const declaration = devis.sapNumeroDeclaration.trim();
  if (!devis.sapActif || declaration === "") return null;
  const cooperative = devis.sapCooperative.trim() || null;
  return { declaration, cooperative, cooperativeUrl: cooperative ? httpsUrl(devis.sapCooperativeLien) : null, advance: devis.sapAvanceImmediate };
}

/** Adresse https publiable, sinon null. */
function httpsUrl(value: string | undefined): string | null {
  const v = (value ?? "").trim();
  if (v === "") return null;
  try {
    const url = new URL(v);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}
