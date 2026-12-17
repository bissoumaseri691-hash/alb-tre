/**
 * Vocabulaire du lavage de vitres : ce que le formulaire du site demande pour chiffrer
 * (lieu, nombre de vitres par type, côtés, hauteur, dernier nettoyage, fréquence, options).
 *
 * Le détail est enregistré sur la demande dans `leads.options.vitres` (SPEC : « options » de
 * la fiche de chiffrage, lues par le moteur de prix en phase 2). Aucun prix ici.
 *
 * SANS Zod : ce fichier est chargé par le formulaire dans le navigateur. Le schéma de
 * validation est dans `window-details.ts` (serveur).
 */
import type { ServiceKey, SoilingLevel } from "./index";

// ---------------------------------------------------------------------------
// Lieu
// ---------------------------------------------------------------------------

export const WINDOW_PLACES = ["maison", "appartement", "commerce", "copropriete"] as const;
export type WindowPlace = (typeof WINDOW_PLACES)[number];

export const WINDOW_PLACE_LABELS: Record<WindowPlace, string> = {
  maison: "Maison",
  appartement: "Appartement",
  commerce: "Commerce ou bureaux",
  copropriete: "Copropriété",
};

/** Prestation du catalogue correspondant à chaque lieu. */
export const WINDOW_PLACE_SERVICE: Record<WindowPlace, ServiceKey> = {
  maison: "vitres",
  appartement: "vitres",
  commerce: "vitres_professionnels",
  copropriete: "vitres_copropriete",
};

/** Prestations de lavage de vitres du catalogue. */
export const WINDOW_SERVICES: readonly ServiceKey[] = ["vitres", "vitres_professionnels", "vitres_copropriete"];

export function isWindowService(value: unknown): value is ServiceKey {
  return typeof value === "string" && (WINDOW_SERVICES as readonly string[]).includes(value);
}

export function isWindowPlace(value: unknown): value is WindowPlace {
  return typeof value === "string" && (WINDOW_PLACES as readonly string[]).includes(value);
}

/** Lieux proposés pour une prestation (lien « Devis » d'une carte de prestation). */
export function windowPlacesForService(service: ServiceKey): WindowPlace[] {
  return WINDOW_PLACES.filter((place) => WINDOW_PLACE_SERVICE[place] === service);
}

// ---------------------------------------------------------------------------
// Quantités
// ---------------------------------------------------------------------------

export const WINDOW_ITEMS = [
  "fenetres",
  "portesFenetres",
  "baies",
  "fenetresToit",
  "vitrines",
  "portesVitrees",
  "entrees",
] as const;
export type WindowItem = (typeof WINDOW_ITEMS)[number];

export const WINDOW_ITEM_LABELS: Record<WindowItem, string> = {
  fenetres: "Fenêtres",
  portesFenetres: "Portes-fenêtres",
  baies: "Baies vitrées",
  fenetresToit: "Fenêtres de toit",
  vitrines: "Vitrines",
  portesVitrees: "Portes vitrées",
  entrees: "Entrées (halls)",
};

/** Aide sous chaque compteur : ce qu'on compte. */
export const WINDOW_ITEM_HINTS: Record<WindowItem, string> = {
  fenetres: "Une fenêtre à 2 battants compte pour 1.",
  portesFenetres: "Fenêtres qui descendent jusqu'au sol.",
  baies: "Grandes vitres, souvent coulissantes.",
  fenetresToit: "Velux et autres fenêtres de toit.",
  vitrines: "Une vitrine = une grande vitre de façade.",
  portesVitrees: "Portes d'entrée, sas, portes de hall.",
  entrees: "Nombre de halls ou de bâtiments.",
};

/** Compteurs proposés selon le lieu, dans l'ordre d'affichage. */
export const WINDOW_ITEMS_BY_PLACE: Record<WindowPlace, readonly WindowItem[]> = {
  maison: ["fenetres", "portesFenetres", "baies", "fenetresToit"],
  appartement: ["fenetres", "portesFenetres", "baies", "fenetresToit"],
  commerce: ["vitrines", "portesVitrees", "fenetres"],
  copropriete: ["entrees", "portesVitrees", "fenetres"],
};

/** Les entrées (halls) se comptent, mais ce ne sont pas des vitres. */
const NOT_PANES: readonly WindowItem[] = ["entrees"];

export const WINDOW_COUNT_MAX = 500;

// ---------------------------------------------------------------------------
// Précisions
// ---------------------------------------------------------------------------

export const WINDOW_SIDES = ["les_deux", "exterieur", "interieur"] as const;
export type WindowSides = (typeof WINDOW_SIDES)[number];
export const WINDOW_SIDES_LABELS: Record<WindowSides, string> = {
  les_deux: "Intérieur et extérieur",
  exterieur: "Extérieur seulement",
  interieur: "Intérieur seulement",
};

/** Hauteur des vitres (maison, commerce, copropriété ; l'appartement donne son étage). */
export const WINDOW_HEIGHTS = ["plain_pied", "un_etage", "plusieurs_etages"] as const;
export type WindowHeight = (typeof WINDOW_HEIGHTS)[number];
export const WINDOW_HEIGHT_LABELS: Record<WindowHeight, string> = {
  plain_pied: "Plain-pied",
  un_etage: "Jusqu'au 1er étage",
  plusieurs_etages: "2 étages ou plus",
};

export const WINDOW_LAST_CLEANED = ["moins_6_mois", "plus_6_mois", "plus_1_an"] as const;
export type WindowLastCleaned = (typeof WINDOW_LAST_CLEANED)[number];
export const WINDOW_LAST_CLEANED_LABELS: Record<WindowLastCleaned, string> = {
  moins_6_mois: "Il y a moins de 6 mois",
  plus_6_mois: "Il y a 6 mois à 1 an",
  plus_1_an: "Plus d'un an ou jamais",
};

/** Niveau de salissure de la fiche de chiffrage, déduit du dernier nettoyage. */
export const WINDOW_LAST_CLEANED_SOILING: Record<WindowLastCleaned, SoilingLevel> = {
  moins_6_mois: "leger",
  plus_6_mois: "standard",
  plus_1_an: "tres_sale",
};

export const WINDOW_FREQUENCIES = ["une_fois", "mensuel", "trimestriel", "semestriel"] as const;
export type WindowFrequency = (typeof WINDOW_FREQUENCIES)[number];
export const WINDOW_FREQUENCY_LABELS: Record<WindowFrequency, string> = {
  une_fois: "Une seule fois",
  mensuel: "Tous les mois",
  trimestriel: "Tous les 3 mois",
  semestriel: "2 fois par an",
};

export const WINDOW_EXTRAS = ["veranda", "petitsCarreaux", "encadrements", "finDeChantier"] as const;
export type WindowExtra = (typeof WINDOW_EXTRAS)[number];
export const WINDOW_EXTRA_LABELS: Record<WindowExtra, string> = {
  veranda: "Une véranda",
  petitsCarreaux: "Des fenêtres à petits carreaux",
  // L'essuyage des cadres et rebords est compris dans le prix ; l'option ne vise que la remise en état.
  encadrements: "Rails et encadrements très encrassés",
  finDeChantier: "Après des travaux (peinture, colle, ciment)",
};

/**
 * Ce qu'il faut laver sur la véranda (décision du dirigeant, 17 décembre 2026) : le toit a son
 * propre forfait, selon la taille. Les surfaces définissent les catégories ; les prix sont dans la grille.
 */
export const WINDOW_VERANDAS = ["parois", "toit", "toit_grande"] as const;
export type WindowVeranda = (typeof WINDOW_VERANDAS)[number];
export const WINDOW_VERANDA_M2 = { parois: 12, toit: 20, toit_grande: 30 } as const satisfies Record<WindowVeranda, number>;
export const WINDOW_VERANDA_LABELS: Record<WindowVeranda, string> = {
  parois: "Sans le toit",
  toit: `Avec le toit, jusqu'à ${WINDOW_VERANDA_M2.toit} m²`,
  toit_grande: `Avec le toit, plus de ${WINDOW_VERANDA_M2.toit} m²`,
};

/** Options proposées selon le lieu. */
export const WINDOW_EXTRAS_BY_PLACE: Record<WindowPlace, readonly WindowExtra[]> = {
  maison: ["veranda", "petitsCarreaux", "encadrements", "finDeChantier"],
  appartement: ["petitsCarreaux", "encadrements", "finDeChantier"],
  commerce: ["encadrements", "finDeChantier"],
  copropriete: ["encadrements", "finDeChantier"],
};

// ---------------------------------------------------------------------------
// Détail enregistré sur la demande
// ---------------------------------------------------------------------------

/** Détail des vitres d'une demande (validé à la lecture par `WindowDetailsSchema`, window-details.ts). */
export type WindowDetails = {
  lieu: WindowPlace;
  quantites: Partial<Record<WindowItem, number>>;
  cotes?: WindowSides;
  hauteur?: WindowHeight;
  dernierNettoyage?: WindowLastCleaned;
  frequence?: WindowFrequency;
  options: WindowExtra[];
  /** Véranda cochée : avec ou sans le toit ; absent = non précisé (à vérifier avec le client). */
  veranda?: WindowVeranda;
};

/** Nombre total de vitres déclarées (les entrées de copropriété ne sont pas des vitres). */
export function windowPaneCount(details: Pick<WindowDetails, "quantites">): number {
  return WINDOW_ITEMS.filter((item) => !NOT_PANES.includes(item)).reduce((sum, item) => sum + (details.quantites[item] ?? 0), 0);
}

/** Détail lisible (fiche de la demande, réponses transmises à l'agent) : libellé → valeur. */
export function describeWindowDetails(details: WindowDetails): Array<{ label: string; value: string }> {
  const lines: Array<{ label: string; value: string }> = [{ label: "Lieu", value: WINDOW_PLACE_LABELS[details.lieu] }];
  for (const item of WINDOW_ITEMS) {
    const n = details.quantites[item];
    if (n !== undefined && n > 0) lines.push({ label: WINDOW_ITEM_LABELS[item], value: String(n) });
  }
  if (details.cotes) lines.push({ label: "Côtés", value: WINDOW_SIDES_LABELS[details.cotes] });
  if (details.hauteur) lines.push({ label: "Hauteur", value: WINDOW_HEIGHT_LABELS[details.hauteur] });
  if (details.dernierNettoyage) lines.push({ label: "Dernier nettoyage", value: WINDOW_LAST_CLEANED_LABELS[details.dernierNettoyage] });
  if (details.frequence) lines.push({ label: "Fréquence", value: WINDOW_FREQUENCY_LABELS[details.frequence] });
  if (details.options.length > 0) {
    lines.push({ label: "À prévoir aussi", value: details.options.map((o) => WINDOW_EXTRA_LABELS[o].toLowerCase()).join(", ") });
  }
  if (details.veranda && details.options.includes("veranda")) lines.push({ label: "Véranda", value: WINDOW_VERANDA_LABELS[details.veranda] });
  return lines;
}


/** Lieux proposés au public : ceux dont la prestation de vitres est proposée. */
export function offeredWindowPlaces(offered: readonly string[]): WindowPlace[] {
  return WINDOW_PLACES.filter((place) => offered.includes(WINDOW_PLACE_SERVICE[place]));
}
