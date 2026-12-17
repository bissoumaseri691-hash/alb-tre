/**
 * Moteur de prix du lavage de vitres — fonction PURE (SPEC « Agent 2 — Pré-devis »).
 * Aucun montant ne vient de l'IA : tout prix sort d'ici, à partir de la grille en base.
 *
 * Ordre du calcul (centimes entiers, chaque ligne arrondie au centime) :
 *  1. vitres : prix par type × côtés lavés × quantité ;
 *  2. ajustement de salissure sur les vitres (coefficient du dernier nettoyage), sauf en fin de
 *     chantier : la majoration « fin de chantier » le remplace ;
 *  3. options sur les vitres : petits carreaux, encadrements très encrassés, fin de chantier ; forfait véranda ;
 *     → prestations ;
 *  4. majoration de hauteur sur les prestations (maison, commerce, copropriété), ou supplément
 *     par étage sans ascenseur (appartement) ;
 *  5. remise sur ce qui précède : offre de bienvenue (1re intervention, si l'appelant l'a jugée
 *     applicable) OU remise de fréquence (passage régulier), jamais les deux : la plus forte
 *     s'applique ; avec l'offre sur un passage régulier, le prix des passages suivants est donné.
 *     Grille « remise dès le 2e passage » : le 1er passage d'une formule régulière n'a pas la
 *     remise de fréquence (l'offre de bienvenue s'y applique si elle vaut), et le prix des
 *     passages suivants, remise comprise, est donné ;
 *  6. frais de déplacement selon la distance ;
 *  7. minimum de facturation (celui du passage unique s'il est réglé), puis arrondi à l'euro ;
 *  8. TVA (ou franchise), TTC, crédit d'impôt éventuel ; avec une coopérative de services à la
 *     personne, c'est elle qui facture le particulier à son domicile, avec sa TVA, même si la
 *     société est en franchise ;
 *  9. temps estimé, nombre de personnes, alerte « sous le coût » (plancher horaire).
 * « Visite nécessaire » (aucun montant) : grille absente, type de vitre non chiffré, quantité
 * inconnue, hauteur ou véranda « sur visite », trop de vitres.
 *
 * Sans Zod ni base : utilisable aussi par le simulateur de Réglages, dans le navigateur.
 */
import {
  SOILING_LEVEL_LABELS,
  WINDOW_FREQUENCY_LABELS,
  WINDOW_HEIGHT_LABELS,
  WINDOW_ITEMS,
  WINDOW_ITEM_LABELS,
  WINDOW_SIDES_LABELS,
  WINDOW_VERANDA_M2,
  windowPaneCount,
  type ContactType,
  type ServiceKey,
  type SoilingLevel,
  type WindowDetails,
  type WindowVeranda,
} from "@/lib/domain";
import { BP_ONE, applyBp, formatEuros, formatPercent, roundToEuro } from "./money";
import { afterTaxCreditCents, taxCreditCents } from "./tax-credit";
import type { StoredWindowGrid } from "./window-grid";

export type PricingConfig = {
  tvaMode: "franchise" | "assujetti";
  tauxTvaParticulierBp: number;
  tauxTvaProBp: number;
  plancherHoraireCents: number;
  seuilDeuxAgentsMinutes: number;
  sap: {
    actif: boolean;
    numeroDeclaration: string;
    /** Coopérative de services à la personne qui porte la déclaration et facture les particuliers ; absente : déclaration en propre. */
    cooperative?: SapCooperative | null;
  };
  /** Frais de déplacement par tranche de distance (croissantes). */
  travelFees: { tranches: ReadonlyArray<{ jusquaKm: number; montantCents: number }> };
};

/** Coopérative de services à la personne : son nom et la TVA qu'elle facture (points de base). */
export type SapCooperative = { nom: string; tauxTvaBp: number };

/** Coopérative en vigueur : crédit d'impôt activé, numéro de déclaration et nom réglés ; sinon null. */
export function activeSapCooperative(config: Pick<PricingConfig, "sap">): SapCooperative | null {
  const { actif, numeroDeclaration, cooperative } = config.sap;
  if (!actif || numeroDeclaration.trim().length === 0 || !cooperative || cooperative.nom.trim().length === 0) return null;
  return { nom: cooperative.nom.trim(), tauxTvaBp: cooperative.tauxTvaBp };
}

/**
 * TVA d'un particulier pour l'entretien courant des vitres de son logement (points de base) :
 * celle de la coopérative quand elle facture, sinon celle de la société ; null = franchise.
 */
export function householdVatRateBp(config: Pick<PricingConfig, "sap" | "tvaMode" | "tauxTvaParticulierBp">): number | null {
  const cooperative = activeSapCooperative(config);
  if (cooperative) return cooperative.tauxTvaBp;
  return config.tvaMode === "franchise" ? null : config.tauxTvaParticulierBp;
}

export type WindowPricingInput = {
  service: ServiceKey;
  clientType: ContactType | null;
  details: WindowDetails;
  soilingLevel: SoilingLevel | null;
  floor: number | null;
  hasElevator: boolean | null;
  distanceKm: number | null;
  /** Hypothèses déjà faites en construisant l'entrée (affichées à la personne qui valide). */
  assumptions?: readonly string[];
  /**
   * Offre de bienvenue déjà jugée applicable à cette demande par l'appelant (réglage actif,
   * dates, lieu, nouveau client : `welcomeOfferFor`). Absente ou null : aucune offre.
   */
  welcomeOffer?: WelcomeOfferApplied | null;
  /**
   * « suivant » : chiffre un passage courant d'une formule régulière (remise de fréquence
   * appliquée, jamais d'offre de bienvenue). Absent : le passage du devis, c'est-à-dire le 1er.
   */
  passage?: "suivant";
};

/** Offre de bienvenue à appliquer : taux (points de base) et libellé de la ligne du devis. */
export type WelcomeOfferApplied = { remiseBp: number; libelle: string };

/** Prix d'un passage courant d'une formule régulière, quand le 1er passage du devis a un autre prix. */
export type FollowingPassages = { totalHtCents: number; totalTtcCents: number; mention: string };

export type QuoteLine = {
  code: string;
  label: string;
  quantity: number | null;
  unitPriceCents: number | null;
  amountCents: number;
};

export type VisitReasonCode =
  | "grille_absente"
  | "quantite_inconnue"
  | "prix_manquant"
  | "hauteur_sur_visite"
  | "veranda_sur_visite"
  | "trop_de_vitres";

export type VisitReason = { code: VisitReasonCode; detail: string };

export type PricedQuote = {
  kind: "devis";
  lines: QuoteLine[];
  /** Somme des lignes avant l'arrondi à l'euro. */
  subtotalCents: number;
  roundingCents: number;
  totalHtCents: number;
  /** Taux en points de base ; null = franchise. */
  vatRateBp: number | null;
  vatCents: number;
  totalTtcCents: number;
  vatMention: string | null;
  /** Temps de travail total (minutes, arrondi aux 5 minutes supérieures). */
  estimatedMinutes: number;
  agentsCount: number;
  /** Durée sur place (minutes) avec ce nombre de personnes. */
  onSiteMinutes: number;
  /** Prix HT sous le plancher horaire × temps estimé. */
  belowCost: boolean;
  taxCredit: { creditCents: number; resteAChargeCents: number; mention: string } | null;
  /** Formule régulière dont le 1er passage a un autre prix (offre de bienvenue, remise dès le 2e passage) : prix des suivants ; sinon null. */
  followingPassages: FollowingPassages | null;
  assumptions: string[];
};

export type PricingResult = PricedQuote | { kind: "visite"; reasons: VisitReason[]; assumptions: string[] };

export const VAT_FRANCHISE_MENTION = "TVA non applicable, art. 293 B du CGI";

function line(code: string, label: string, amountCents: number, quantity: number | null = null, unitPriceCents: number | null = null): QuoteLine {
  return { code, label, quantity, unitPriceCents, amountCents };
}

/** Frais de la tranche de distance ; au-delà de la dernière tranche, la dernière s'applique. */
export function travelFeeCents(distanceKm: number | null, tranches: PricingConfig["travelFees"]["tranches"]): number {
  if (distanceKm === null || tranches.length === 0) return 0;
  const tranche = tranches.find((t) => distanceKm <= t.jusquaKm) ?? tranches[tranches.length - 1];
  return tranche.montantCents;
}

const VERANDA_LINE_LABELS: Record<WindowVeranda, string> = {
  parois: "Véranda, parois sans le toit (forfait)",
  toit: "Véranda, parois et toit (forfait)",
  toit_grande: "Grande véranda, parois et toit (forfait)",
};

/** Arrondi aux 5 minutes supérieures (temps de travail affiché et utilisé pour le plancher). */
function roundUpMinutes(minutes: number): number {
  return Math.max(5, Math.ceil(Math.round(minutes * 100) / 100 / 5) * 5);
}

export function priceWindows(input: WindowPricingInput, stored: StoredWindowGrid | null, config: PricingConfig): PricingResult {
  const assumptions = [...(input.assumptions ?? [])];
  if (!stored) {
    return { kind: "visite", reasons: [{ code: "grille_absente", detail: "Aucune grille tarifaire réglée pour cette prestation." }], assumptions };
  }
  const { grid } = stored;
  const d = input.details;
  const frequency = d.frequence ?? "une_fois";
  const minimumCents = frequency === "une_fois" && grid.minimumPonctuelCents != null ? grid.minimumPonctuelCents : stored.minimumCents;
  const reasons: VisitReason[] = [];

  const sides = d.cotes ?? "les_deux";
  if (!d.cotes) assumptions.push("Côtés non précisés : intérieur et extérieur comptés.");
  const soiling = input.soilingLevel ?? "standard";
  if (!input.soilingLevel) assumptions.push("État des vitres non précisé : salissure standard comptée.");
  const sidesBp = grid.cotesBp[sides];

  // 1. Vitres
  const lines: QuoteLine[] = [];
  let articlesCents = 0;
  let minutes = 0;
  for (const item of WINDOW_ITEMS) {
    const qty = d.quantites[item] ?? 0;
    if (qty <= 0) continue;
    const article = grid.articles[item];
    if (!article) {
      reasons.push({ code: "prix_manquant", detail: `Aucun prix réglé pour : ${WINDOW_ITEM_LABELS[item].toLowerCase()}.` });
      continue;
    }
    const unit = applyBp(article.prixCents, sidesBp);
    const amount = unit * qty;
    articlesCents += amount;
    minutes += (article.minutes * qty * sidesBp) / BP_ONE;
    lines.push(line(`vitres:${item}`, `${WINDOW_ITEM_LABELS[item]} (${WINDOW_SIDES_LABELS[sides].toLowerCase()})`, amount, qty, unit));
  }
  const hasVeranda = d.options.includes("veranda");
  if (articlesCents === 0 && lines.length === 0 && !hasVeranda && reasons.length === 0) {
    reasons.push({ code: "quantite_inconnue", detail: "Nombre de vitres inconnu." });
  }
  const panes = windowPaneCount(d);
  if (grid.visiteAuDelaDeVitres !== null && panes > grid.visiteAuDelaDeVitres) {
    reasons.push({ code: "trop_de_vitres", detail: `${panes} vitres : au-delà de ${grid.visiteAuDelaDeVitres}, une visite est prévue.` });
  }

  // 2. Salissure (sur les vitres) ; en fin de chantier, la majoration dédiée la remplace.
  const afterWorksBp = d.options.includes("finDeChantier") ? (grid.finDeChantierBp ?? 0) : 0;
  if (d.options.includes("finDeChantier") && afterWorksBp === 0) {
    assumptions.push("Fin de chantier signalée : aucune majoration réglée dans la grille, prix à vérifier.");
  }
  const soilingBp = afterWorksBp > 0 ? BP_ONE : grid.salissureBp[soiling];
  const soilingAdjust = applyBp(articlesCents, soilingBp) - articlesCents;
  if (soilingAdjust !== 0) {
    lines.push(line("salissure", `Ajustement selon l'état (${SOILING_LEVEL_LABELS[soiling].toLowerCase()}, ${signedPercent(soilingBp - BP_ONE)})`, soilingAdjust));
  }
  minutes = (minutes * soilingBp) / BP_ONE;

  // 3. Options
  let optionsCents = 0;
  if (d.options.includes("petitsCarreaux") && grid.petitsCarreauxBp > 0) {
    const amount = applyBp(articlesCents, grid.petitsCarreauxBp);
    optionsCents += amount;
    lines.push(line("petits_carreaux", `Fenêtres à petits carreaux (+${formatPercent(grid.petitsCarreauxBp)})`, amount));
  }
  if (d.options.includes("encadrements") && grid.encadrementsBp > 0) {
    const amount = applyBp(articlesCents, grid.encadrementsBp);
    optionsCents += amount;
    lines.push(line("encadrements", `Rails et encadrements très encrassés (+${formatPercent(grid.encadrementsBp)})`, amount));
  }
  if (afterWorksBp > 0) {
    const amount = applyBp(articlesCents, afterWorksBp);
    optionsCents += amount;
    lines.push(line("fin_de_chantier", `Fin de chantier : peinture, colle, ciment (+${formatPercent(afterWorksBp)})`, amount));
  }
  minutes =
    (minutes * (BP_ONE + (d.options.includes("petitsCarreaux") ? grid.petitsCarreauxBp : 0) + (d.options.includes("encadrements") ? grid.encadrementsBp : 0) + afterWorksBp)) / BP_ONE;
  if (hasVeranda) {
    // Le toit n'est jamais compris en silence : il a son forfait, sinon il se chiffre sur photos ou visite.
    const kind = d.veranda ?? "parois";
    const price = kind === "parois" ? grid.veranda : kind === "toit" ? grid.verandaToit : grid.verandaToitGrande;
    if (!price) {
      reasons.push({ code: "veranda_sur_visite", detail: kind === "parois" ? "Véranda : chiffrée sur visite." : "Véranda avec toit : chiffrée sur photos ou visite." });
    } else {
      optionsCents += price.prixCents;
      minutes += price.minutes;
      lines.push(line("veranda", VERANDA_LINE_LABELS[kind], price.prixCents, 1, price.prixCents));
      if (!d.veranda) assumptions.push(`Véranda : toit et taille non précisés, parois seules comptées (forfait jusqu'à ${WINDOW_VERANDA_M2.parois} m²). À vérifier avant l'envoi.`);
      else if (kind === "parois") assumptions.push(`Véranda sans le toit : forfait prévu jusqu'à ${WINDOW_VERANDA_M2.parois} m², taille à vérifier.`);
      else assumptions.push(`Toit de véranda (forfait jusqu'à ${WINDOW_VERANDA_M2[kind]} m²) : demander 2 photos avant de valider (taille, pente, hauteur, accès).`);
    }
  }
  const prestationsCents = articlesCents + soilingAdjust + optionsCents;

  // 4. Hauteur ou étages sans ascenseur
  let accessCents = 0;
  if (d.lieu === "appartement") {
    const { aPartirDe, parEtageCents } = grid.etageSansAscenseur;
    if (input.hasElevator === false && input.floor !== null && input.floor >= aPartirDe && parEtageCents > 0) {
      const floors = input.floor - aPartirDe + 1;
      accessCents = floors * parEtageCents;
      lines.push(line("etages", `Accès sans ascenseur (${input.floor}ᵉ étage)`, accessCents, floors, parEtageCents));
    }
  } else {
    const height = d.hauteur ?? "plain_pied";
    if (!d.hauteur) assumptions.push("Hauteur non précisée : plain-pied compté.");
    const heightBp = grid.hauteurBp[height];
    if (heightBp === null) {
      reasons.push({ code: "hauteur_sur_visite", detail: `Hauteur « ${WINDOW_HEIGHT_LABELS[height].toLowerCase()} » : chiffrée sur visite.` });
    } else if (heightBp > 0) {
      accessCents = applyBp(prestationsCents, heightBp);
      minutes = (minutes * (BP_ONE + heightBp)) / BP_ONE;
      lines.push(line("hauteur", `Majoration hauteur (${WINDOW_HEIGHT_LABELS[height].toLowerCase()}, +${formatPercent(heightBp)})`, accessCents));
    }
  }

  if (reasons.length > 0) return { kind: "visite", reasons, assumptions };

  // 5. Offre de bienvenue OU remise de fréquence (non cumulables : la plus forte s'applique)
  const frequencyBp = grid.frequenceRemiseBp[frequency];
  const following = input.passage === "suivant";
  // Remise dès le 2e passage : le passage du devis (le 1er) n'a pas la remise de fréquence.
  const firstWithoutDiscount = grid.remiseDesLe2ePassage === true && frequency !== "une_fois" && frequencyBp > 0 && !following;
  const discountBp = firstWithoutDiscount ? 0 : frequencyBp;
  const welcome = !following && input.welcomeOffer && input.welcomeOffer.remiseBp > 0 ? input.welcomeOffer : null;
  const welcomeApplied = welcome !== null && welcome.remiseBp >= discountBp;
  if (welcome && !welcomeApplied) {
    assumptions.push(`Offre de bienvenue (-${formatPercent(welcome.remiseBp)}) non appliquée : la remise de passage régulier (-${formatPercent(discountBp)}) est plus forte.`);
  }
  let discountCents = 0;
  if (welcome && welcomeApplied) {
    discountCents = -applyBp(prestationsCents + accessCents, welcome.remiseBp);
    lines.push(line("bienvenue", `${welcome.libelle} (-${formatPercent(welcome.remiseBp)})`, discountCents));
  } else if (discountBp > 0) {
    discountCents = -applyBp(prestationsCents + accessCents, discountBp);
    lines.push(line("frequence", `Remise passage régulier (${WINDOW_FREQUENCY_LABELS[frequency].toLowerCase()}, -${formatPercent(discountBp)})`, discountCents));
  }

  // 6. Déplacement
  const travel = travelFeeCents(input.distanceKm, config.travelFees.tranches);
  if (input.distanceKm === null && config.travelFees.tranches.length > 0) {
    assumptions.push("Distance inconnue : déplacement non compté.");
  }
  if (travel > 0) {
    lines.push(line("deplacement", `Déplacement (${formatKm(input.distanceKm)})`, travel));
  }

  // 7. Minimum puis arrondi
  let subtotal = prestationsCents + accessCents + discountCents + travel;
  if (subtotal < minimumCents) {
    lines.push(line("minimum", "Complément au minimum de facturation", minimumCents - subtotal));
    subtotal = minimumCents;
  }
  const totalHt = roundToEuro(subtotal);
  const rounding = totalHt - subtotal;
  if (rounding !== 0) lines.push(line("arrondi", "Arrondi à l'euro", rounding));

  // 8. TVA, TTC, crédit d'impôt
  const atHome = d.lieu === "maison" || d.lieu === "appartement";
  const sapOk = config.sap.actif && config.sap.numeroDeclaration.trim().length > 0;
  // Services à la personne : l'entretien courant du logement d'un particulier. Le lavage de fin de
  // chantier est une remise en état (prestation spécialisée) : il n'ouvre pas droit au crédit d'impôt.
  const sapEligible = sapOk && atHome && input.clientType !== "pro" && !d.options.includes("finDeChantier");
  // Coopérative : elle facture les prestations éligibles, avec sa TVA ; le reste est facturé par la société.
  const cooperative = sapEligible ? activeSapCooperative(config) : null;
  const franchise = cooperative === null && config.tvaMode === "franchise";
  const vatRateBp = cooperative ? cooperative.tauxTvaBp : franchise ? null : input.clientType === "pro" ? config.tauxTvaProBp : config.tauxTvaParticulierBp;
  const vatCents = vatRateBp === null ? 0 : applyBp(totalHt, vatRateBp);
  const totalTtc = totalHt + vatCents;
  const declaration = config.sap.numeroDeclaration.trim();
  const taxCredit = sapEligible
    ? {
        creditCents: taxCreditCents(totalTtc),
        resteAChargeCents: afterTaxCreditCents(totalTtc),
        mention: cooperative
          ? `Crédit d'impôt de 50 % des sommes versées pour les services à la personne (art. 199 sexdecies du CGI), dans la limite des plafonds en vigueur. Prestation facturée par la coopérative ${cooperative.nom}, déclarée services à la personne sous le n° ${declaration}.`
          : `Crédit d'impôt de 50 % des sommes versées pour les services à la personne (art. 199 sexdecies du CGI), dans la limite des plafonds en vigueur. Déclaration n° ${declaration}.`,
      }
    : null;

  // 9. Temps, équipe, plancher
  const estimatedMinutes = roundUpMinutes(minutes);
  const agentsCount = estimatedMinutes > config.seuilDeuxAgentsMinutes ? 2 : 1;
  const onSiteMinutes = roundUpMinutes(estimatedMinutes / agentsCount);
  // Prix HT / heures de travail < plancher horaire (comparaison entière).
  const belowCost = totalHt * 60 < config.plancherHoraireCents * estimatedMinutes;

  // Formule régulière dont le 1er passage a un autre prix (offre de bienvenue, ou remise dès le
  // 2e passage) : les passages suivants, sans l'offre et avec la remise de fréquence.
  let followingPassages: FollowingPassages | null = null;
  if (frequency !== "une_fois" && !following && (welcomeApplied || firstWithoutDiscount)) {
    const regular = priceWindows({ ...input, welcomeOffer: null, passage: "suivant", assumptions: [] }, stored, config);
    if (regular.kind === "devis") {
      const price = vatRateBp === null ? formatEuros(regular.totalTtcCents) : `${formatEuros(regular.totalTtcCents)} TTC`;
      const first = welcomeApplied ? "Offre valable pour la 1re intervention." : "1er passage sans la remise de passage régulier.";
      const included = firstWithoutDiscount ? `, remise de passage régulier (-${formatPercent(frequencyBp)}) comprise` : "";
      followingPassages = {
        totalHtCents: regular.totalHtCents,
        totalTtcCents: regular.totalTtcCents,
        mention: `${first} Passages suivants (${WINDOW_FREQUENCY_LABELS[frequency].toLowerCase()}) : ${price} par passage${included}.`,
      };
    }
  }

  return {
    kind: "devis",
    lines,
    subtotalCents: subtotal,
    roundingCents: rounding,
    totalHtCents: totalHt,
    vatRateBp,
    vatCents,
    totalTtcCents: totalTtc,
    vatMention: franchise ? VAT_FRANCHISE_MENTION : null,
    estimatedMinutes,
    agentsCount,
    onSiteMinutes,
    belowCost,
    taxCredit,
    followingPassages,
    assumptions,
  };
}

function signedPercent(bp: number): string {
  return `${bp >= 0 ? "+" : "-"}${formatPercent(Math.abs(bp))}`;
}

function formatKm(km: number | null): string {
  if (km === null) return "distance inconnue";
  return `${String(Math.round(km * 10) / 10).replace(".", ",")} km`;
}
