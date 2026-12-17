/**
 * Page « Tarifs » du site (réglage `site.afficherTarifs`, décision du dirigeant) : prix publics
 * lus dans la grille des vitres (Réglages > Grille tarifaire) et exemples calculés par le moteur
 * de prix, celui-là même qui chiffre les devis. AUCUN montant n'est écrit ici ni produit par
 * l'IA : sans grille, rien n'est affiché. Fonction PURE (testée).
 *
 * Pourquoi cette page : « prix laveur de vitres », « tarif nettoyage vitres »… sont parmi les
 * recherches les plus fréquentes du métier, et les assistants IA citent volontiers un prix
 * indicatif (recherche du 7 décembre 2026, docs/visibilite-locale.md).
 */
import { WINDOW_ITEMS, WINDOW_ITEM_LABELS, WINDOW_VERANDA_M2, type ContactType, type ServiceKey, type WindowDetails, type WindowItem, type WindowVeranda } from "@/lib/domain";
import { BP_ONE, VAT_FRANCHISE_MENTION, applyBp, formatPercent, householdVatRateBp, priceWindows, type PricingConfig, type StoredWindowGrid } from "@/lib/pricing";
import { siteFormulas, type SiteFormula } from "./formulas";

/** Adresse de la page. */
export const PRICES_PATH = "/tarifs";

export type PriceAudience = "particuliers" | "pros";

/** `cents` : prix affiché (TTC pour un particulier quand la TVA s'applique) ; `htCents` : le même prix hors taxes. */
export type PublicPriceRow = { item: WindowItem; label: string; cents: number; htCents: number };

/** Forfait véranda affiché : ce qu'il comprend et jusqu'à quelle taille sont toujours dits. */
export type PublicVeranda = { kind: WindowVeranda; label: string; cents: number; htCents: number };

const VERANDA_LABELS: Record<WindowVeranda, string> = {
  parois: `Véranda sans le toit, jusqu'à ${WINDOW_VERANDA_M2.parois} m²`,
  toit: `Véranda avec son toit, jusqu'à ${WINDOW_VERANDA_M2.toit} m²`,
  toit_grande: `Grande véranda avec son toit, de ${WINDOW_VERANDA_M2.toit} à ${WINDOW_VERANDA_M2.toit_grande} m²`,
};

export type PublicPriceTable = {
  audience: PriceAudience;
  /** Prix d'une vitre de chaque type chiffré, intérieur et extérieur. */
  rows: PublicPriceRow[];
  /** Minimum par passage. */
  minimumCents: number;
  /** Minimum d'un passage unique, s'il diffère du minimum par passage ; sinon null. */
  oneOffMinimumCents: number | null;
  /** Forfaits véranda réglés, du plus petit au plus grand ; vide = sur photos ou visite. */
  verandas: PublicVeranda[];
  /** « TVA non applicable, art. 293 B du CGI », « TTC » ou « HT ». */
  taxLabel: string;
  /**
   * TVA comprise dans les prix affichés (points de base) ; null : aucune (franchise, ou prix HT des
   * professionnels). Non null : la page donne aussi le prix hors taxes (arrêté du 17 mars 2015, art. 4).
   */
  vatRateBp: number | null;
};

export type PriceExample = {
  audience: PriceAudience;
  /** « Maison de plain-pied », « Appartement », « Commerce ». */
  title: string;
  /** « 8 fenêtres, 2 portes-fenêtres et 1 baie vitrée ». */
  detail: string;
  /** Prix d'un passage unique. */
  oneOffCents: number;
  /** Le minimum par passage s'applique : le prix dépasse la somme des vitres. */
  minimumApplied: boolean;
  /** Prix d'un passage avec la formule régulière la plus courante, si elle a une remise. */
  regular: { label: string; cents: number; fromSecond: boolean } | null;
  taxLabel: string;
  /** Reste à la charge du particulier après le crédit d'impôt (passage unique) ; null : pas de crédit d'impôt. */
  afterTaxCreditCents: number | null;
};

/** Un cas chiffré par le moteur : prix TTC, part rendue par le crédit d'impôt, reste à charge. */
export type TaxCreditExample = {
  title: string;
  detail: string;
  priceCents: number;
  /** Le même prix hors taxes. */
  htCents: number;
  creditCents: number;
  afterCents: number;
};

/** Crédit d'impôt « services à la personne » en chiffres ; null s'il n'est pas activé. */
export type PublicTaxCredit = {
  /** Cas mis en avant en haut de l'accueil : la maison de plain-pied, sinon le premier exemple chiffré. */
  featured: TaxCreditExample;
  /** Tous les cas (page « Crédit d'impôt ») : véranda, maison, appartement. */
  examples: TaxCreditExample[];
};

export type PublicPrices = {
  particuliers: PublicPriceTable | null;
  pros: PublicPriceTable | null;
  /** Prix d'une fenêtre (particuliers, deux côtés) : « dès 10 € la fenêtre ». */
  windowFromCents: number | null;
  /** Formules d'abonnement (remises de la grille des particuliers). */
  formulas: SiteFormula[];
  /** Ce qui fait varier le prix : libellé court et valeur de la grille (« Petits carreaux », « +50 % »). */
  adjustments: PriceAdjustment[];
  /** Frais de déplacement par tranche ; vide si aucun frais. */
  travel: Array<{ label: string; cents: number }>;
  /** Aucune TVA nulle part (société en franchise, sans coopérative) : la mention est dite une seule fois. */
  vatFranchise: boolean;
  examples: PriceExample[];
  taxCredit: PublicTaxCredit | null;
};

/** `note` : condition dite sous la valeur (« hors crédit d'impôt, sur devis »). */
export type PriceAdjustment = { label: string; value: string; note?: string };

export type PricesInput = {
  /** Grille des particuliers (`vitres`). */
  particuliers: StoredWindowGrid | null;
  /** Grille des commerces et bureaux (`vitres_professionnels`), si la prestation est proposée. */
  pros: StoredWindowGrid | null;
  config: PricingConfig;
};

const FREQUENCY_ADJECTIVE = { semestriel: "2 fois par an", trimestriel: "tous les 3 mois", mensuel: "tous les mois" } as const;

/** TVA comprise dans les prix affichés à ce public ; null : aucune (franchise, ou prix HT des professionnels). */
function includedVatBp(config: PricingConfig, audience: PriceAudience): number | null {
  return audience === "particuliers" ? householdVatRateBp(config) : null;
}

function taxLabel(config: PricingConfig, audience: PriceAudience): string {
  if (audience === "particuliers") return householdVatRateBp(config) === null ? VAT_FRANCHISE_MENTION : "TTC";
  return config.tvaMode === "franchise" ? VAT_FRANCHISE_MENTION : "HT";
}

/** Prix affiché d'un montant HT : TTC pour les particuliers si la TVA s'applique, sinon tel quel. */
function shown(htCents: number, config: PricingConfig, audience: PriceAudience): number {
  const vatBp = includedVatBp(config, audience);
  return vatBp === null ? htCents : htCents + applyBp(htCents, vatBp);
}

function table(stored: StoredWindowGrid | null, config: PricingConfig, audience: PriceAudience): PublicPriceTable | null {
  if (!stored) return null;
  const rows = WINDOW_ITEMS.flatMap((item) => {
    const article = stored.grid.articles[item];
    return article && article.prixCents > 0 ? [{ item, label: WINDOW_ITEM_LABELS[item], cents: shown(article.prixCents, config, audience), htCents: article.prixCents }] : [];
  });
  if (rows.length === 0) return null;
  const oneOff = stored.grid.minimumPonctuelCents ?? null;
  const { veranda, verandaToit, verandaToitGrande } = stored.grid;
  const verandas = ([["parois", veranda], ["toit", verandaToit], ["toit_grande", verandaToitGrande]] as const).flatMap(([kind, price]) =>
    price && price.prixCents > 0 ? [{ kind, label: VERANDA_LABELS[kind], cents: shown(price.prixCents, config, audience), htCents: price.prixCents }] : [],
  );
  return {
    audience,
    rows,
    minimumCents: shown(stored.minimumCents, config, audience),
    oneOffMinimumCents: oneOff !== null && oneOff !== stored.minimumCents ? shown(oneOff, config, audience) : null,
    verandas,
    taxLabel: taxLabel(config, audience),
    vatRateBp: includedVatBp(config, audience),
  };
}

function adjustments(stored: StoredWindowGrid, config: PricingConfig): PriceAdjustment[] {
  const g = stored.grid;
  const out: PriceAdjustment[] = [];
  if (g.cotesBp.exterieur > 0 && g.cotesBp.exterieur < BP_ONE) out.push({ label: "Extérieur seulement", value: `${formatPercent(g.cotesBp.exterieur)} du prix` });
  if (g.cotesBp.interieur > 0 && g.cotesBp.interieur < BP_ONE) out.push({ label: "Intérieur seulement", value: `${formatPercent(g.cotesBp.interieur)} du prix` });
  if (g.petitsCarreauxBp > 0) out.push({ label: "Petits carreaux", value: `+${formatPercent(g.petitsCarreauxBp)}` });
  if (g.encadrementsBp > 0) out.push({ label: "Rails et encadrements très encrassés", value: `+${formatPercent(g.encadrementsBp)}` });
  if (g.salissureBp.tres_sale > BP_ONE) out.push({ label: "Vitres très encrassées", value: `+${formatPercent(g.salissureBp.tres_sale - BP_ONE)}` });
  if ((g.finDeChantierBp ?? 0) > 0) {
    // Le moteur n'accorde jamais le crédit d'impôt à une fin de chantier (remise en état) : le dire à côté du prix.
    const credit = config.sap.actif && config.sap.numeroDeclaration.trim() !== "";
    out.push({ label: "Fin de chantier (peinture, colle)", value: `+${formatPercent(g.finDeChantierBp ?? 0)}`, ...(credit ? { note: "hors crédit d'impôt, sur devis" } : {}) });
  }
  const { aPartirDe, parEtageCents } = g.etageSansAscenseur;
  if (parEtageCents > 0) {
    out.push({ label: `Sans ascenseur, dès le ${aPartirDe}ᵉ étage`, value: `+${euros(shown(parEtageCents, config, "particuliers"))} par étage` });
  }
  for (const [height, label] of [
    ["un_etage", "Travail en hauteur (vitres à l'étage)"],
    ["plusieurs_etages", "2 étages ou plus"],
  ] as const) {
    const bp = g.hauteurBp[height];
    if (bp === null) out.push({ label, value: "sur visite" });
    else if (bp > 0) out.push({ label, value: `+${formatPercent(bp)}` });
  }
  return out;
}

/** « 10 € », « 12,50 € » : montant public lisible (centimes entiers, sans flottant). */
export function euros(cents: number): string {
  const whole = Math.trunc(cents / 100);
  const rest = Math.abs(cents % 100);
  const head = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(whole);
  return rest === 0 ? `${head} €` : `${head},${String(rest).padStart(2, "0")} €`;
}

type ExampleSpec = {
  audience: PriceAudience;
  service: ServiceKey;
  clientType: ContactType;
  title: string;
  detail: string;
  details: Omit<WindowDetails, "frequence">;
  floor: number | null;
  hasElevator: boolean | null;
};

type TaxCreditCase = { title: string; detail: string; details: Omit<WindowDetails, "frequence">; floor: number | null; hasElevator: boolean | null };

/**
 * Cas mis en avant en haut de l'accueil : la maison de plain-pied des publicités (retour d'un
 * relecteur, 11 décembre 2026 : la plupart des visiteurs viennent pour leur maison, et le prix du
 * site doit être celui de la publicité). La véranda, mise en avant le 10 décembre, reste dans les exemples.
 */
const HOUSE_CASE: TaxCreditCase = {
  title: "Maison de plain-pied",
  detail: "8 fenêtres, 2 portes-fenêtres et 1 baie vitrée",
  details: { lieu: "maison", quantites: { fenetres: 8, portesFenetres: 2, baies: 1 }, cotes: "les_deux", hauteur: "plain_pied", options: [] },
  floor: null,
  hasElevator: null,
};

/** Cas types chiffrés par le moteur (sans déplacement) ; un cas que la grille ne chiffre pas est omis. */
const EXAMPLES: readonly ExampleSpec[] = [
  // Le prix annoncé sur l'accueil en premier, puis la même maison avec un étage.
  { audience: "particuliers", service: "vitres", clientType: "particulier", ...HOUSE_CASE },
  {
    audience: "particuliers",
    service: "vitres",
    clientType: "particulier",
    title: "Maison avec un étage",
    detail: "8 fenêtres, 2 portes-fenêtres et 1 baie vitrée",
    details: { lieu: "maison", quantites: { fenetres: 8, portesFenetres: 2, baies: 1 }, cotes: "les_deux", hauteur: "un_etage", options: [] },
    floor: null,
    hasElevator: null,
  },
  {
    audience: "particuliers",
    service: "vitres",
    clientType: "particulier",
    title: "Appartement",
    detail: "4 fenêtres et 1 porte-fenêtre, avec ascenseur",
    details: { lieu: "appartement", quantites: { fenetres: 4, portesFenetres: 1 }, cotes: "les_deux", options: [] },
    floor: 2,
    hasElevator: true,
  },
  {
    audience: "pros",
    service: "vitres_professionnels",
    clientType: "pro",
    title: "Commerce",
    detail: "2 vitrines et 1 porte vitrée",
    details: { lieu: "commerce", quantites: { vitrines: 2, portesVitrees: 1 }, cotes: "les_deux", hauteur: "plain_pied", options: [] },
    floor: null,
    hasElevator: null,
  },
];

function examples(input: PricesInput, formulas: SiteFormula[]): PriceExample[] {
  // Formule montrée dans les exemples : tous les 3 mois si elle a une remise, sinon la première.
  const formula = formulas.find((f) => f.frequency === "trimestriel") ?? formulas[0] ?? null;
  return EXAMPLES.flatMap((spec) => {
    const stored = spec.audience === "particuliers" ? input.particuliers : input.pros;
    if (!stored) return [];
    const price = (frequence: WindowDetails["frequence"]) => {
      const result = priceWindows(
        {
          service: spec.service,
          clientType: spec.clientType,
          details: { ...spec.details, frequence },
          soilingLevel: "standard",
          floor: spec.floor,
          hasElevator: spec.hasElevator,
          distanceKm: null,
        },
        stored,
        input.config,
      );
      if (result.kind !== "devis") return null;
      // Formule dont le 1er passage a un autre prix : le prix courant est celui des passages suivants.
      const following = result.followingPassages;
      const amount = following ?? result;
      return {
        cents: spec.audience === "particuliers" ? amount.totalTtcCents : amount.totalHtCents,
        afterTaxCreditCents: result.taxCredit?.resteAChargeCents ?? null,
        minimumApplied: result.lines.some((l) => l.code === "minimum"),
        // « dès le 2e passage » seulement si le 1er passage de la formule coûte autre chose.
        fromSecond: following !== null && following.totalHtCents !== result.totalHtCents,
      };
    };
    const once = price("une_fois");
    if (once === null) return [];
    const oneOff = once.cents;
    const regular = formula ? price(formula.frequency) : null;
    const regularCents = regular?.cents ?? null;
    return [
      {
        audience: spec.audience,
        title: spec.title,
        detail: spec.detail,
        oneOffCents: oneOff,
        minimumApplied: once.minimumApplied,
        regular:
          formula && regular && regularCents !== null && regularCents < oneOff
            ? { label: FREQUENCY_ADJECTIVE[formula.frequency], cents: regularCents, fromSecond: regular.fromSecond }
            : null,
        taxLabel: taxLabel(input.config, spec.audience),
        afterTaxCreditCents: once.afterTaxCreditCents,
      },
    ];
  });
}

/** Véranda seule, au forfait d'appel : sans le toit. */
const VERANDA_CASE: TaxCreditCase = {
  title: "Véranda",
  detail: `Sans le toit, jusqu'à ${WINDOW_VERANDA_M2.parois} m², intérieur et extérieur`,
  details: { lieu: "maison", quantites: {}, cotes: "les_deux", hauteur: "plain_pied", options: ["veranda"], veranda: "parois" },
  floor: null,
  hasElevator: null,
};

/** Le cas « Véranda » chiffré par le moteur (page « Nettoyage de véranda ») ; null s'il n'est pas chiffré. */
export function verandaTaxCreditExample(taxCredit: PublicTaxCredit | null): TaxCreditExample | null {
  return taxCredit?.examples.find((e) => e.title === VERANDA_CASE.title) ?? null;
}

/**
 * Crédit d'impôt en chiffres : chaque cas est chiffré par le moteur (prix TTC d'un passage
 * unique, sans déplacement), qui dit lui-même s'il ouvre droit au crédit d'impôt. Aucun cas
 * éligible (crédit d'impôt non activé, grille absente) : null.
 */
function taxCreditFigures(input: PricesInput): PublicTaxCredit | null {
  const stored = input.particuliers;
  if (!stored) return null;
  // Maison de plain-pied, véranda, appartement (la maison avec un étage reste sur la page Tarifs).
  const cases: TaxCreditCase[] = [HOUSE_CASE, VERANDA_CASE, ...EXAMPLES.filter((e) => e.audience === "particuliers" && e.details.lieu !== "maison")];
  const examples = cases.flatMap((c): TaxCreditExample[] => {
    const result = priceWindows(
      { service: "vitres", clientType: "particulier", details: { ...c.details, frequence: "une_fois" }, soilingLevel: "standard", floor: c.floor, hasElevator: c.hasElevator, distanceKm: null },
      stored,
      input.config,
    );
    if (result.kind !== "devis" || !result.taxCredit) return [];
    return [
      {
        title: c.title,
        detail: c.detail,
        priceCents: result.totalTtcCents,
        htCents: result.totalHtCents,
        creditCents: result.taxCredit.creditCents,
        afterCents: result.taxCredit.resteAChargeCents,
      },
    ];
  });
  return examples.length > 0 ? { featured: examples[0], examples } : null;
}

/** Prix publics ; null si la grille des particuliers n'est pas réglée (la page n'existe pas). */
export function publicPrices(input: PricesInput): PublicPrices | null {
  const particuliers = table(input.particuliers, input.config, "particuliers");
  if (!particuliers || !input.particuliers) return null;
  const formulas = siteFormulas(input.particuliers.grid.frequenceRemiseBp, input.particuliers.grid.remiseDesLe2ePassage === true);
  const tranches = input.config.travelFees.tranches;
  const travel = tranches.some((t) => t.montantCents > 0)
    ? tranches.map((t, i) => ({
        label: i === 0 ? `Jusqu'à ${t.jusquaKm} km` : `De ${tranches[i - 1].jusquaKm} à ${t.jusquaKm} km`,
        cents: shown(t.montantCents, input.config, "particuliers"),
      }))
    : [];
  return {
    particuliers,
    pros: table(input.pros, input.config, "pros"),
    windowFromCents: particuliers.rows.find((r) => r.item === "fenetres")?.cents ?? null,
    formulas,
    adjustments: adjustments(input.particuliers, input.config),
    travel,
    vatFranchise: input.config.tvaMode === "franchise" && householdVatRateBp(input.config) === null,
    examples: examples(input, formulas),
    taxCredit: taxCreditFigures(input),
  };
}

/**
 * Le cas mis en avant, en une phrase (FAQ des tarifs, llms.txt) : ce que comprend le prix est
 * toujours dit, un prix de maison sans le nombre de vitres ne voudrait rien dire.
 */
export function taxCreditExampleSentence(ex: TaxCreditExample): string {
  const detail = ex.detail.charAt(0).toLowerCase() + ex.detail.slice(1);
  return `Exemple : ${ex.title.toLowerCase()} (${detail}), ${euros(ex.priceCents)} TTC, dont ${euros(ex.creditCents)} de crédit d'impôt.`;
}

/**
 * Question « prix » d'une page de commune (`inName` : « à Avon », « au Mée-sur-Seine ») : les
 * prix de la grille, les mêmes dans toute la zone, et le cas mis en avant du crédit d'impôt.
 * Null sans grille des particuliers.
 */
export function communePriceFaq(prices: PublicPrices, inName: string): { question: string; answer: string } | null {
  const p = prices.particuliers;
  if (!p || p.rows.length === 0) return null;
  const tax = p.vatRateBp !== null ? " TTC" : "";
  const unitList = p.rows.map((r) => `${r.label.toLowerCase()} ${euros(r.cents)}`).join(", ");
  const travel = prices.travel.length === 0 ? ", sans frais de déplacement" : "";
  const credit = prices.taxCredit ? ` ${taxCreditExampleSentence(prices.taxCredit.featured)}` : "";
  return {
    question: `Combien coûte un laveur de vitres ${inName} ?`,
    answer: `Les mêmes prix que dans toute notre zone${travel}. Par vitre, intérieur et extérieur : ${unitList}${tax}, avec un minimum de ${euros(p.minimumCents)}${tax} par passage.${credit} Votre devis donne le prix exact.`,
  };
}

/** Questions fréquentes de la page Tarifs : réponses construites à partir des mêmes chiffres. */
export function pricesFaq(prices: PublicPrices, where: string | null): Array<{ question: string; answer: string }> {
  const p = prices.particuliers;
  const items: Array<{ question: string; answer: string }> = [];
  const firstExample = prices.examples.find((e) => e.audience === "particuliers");
  if (p) {
    const unitList = p.rows.map((r) => `${r.label.toLowerCase()} ${euros(r.cents)}`).join(", ");
    items.push({
      question: `Combien coûte un lavage de vitres${where ? ` à ${where}` : ""} ?`,
      answer:
        `Par vitre, intérieur et extérieur : ${unitList}. Minimum de ${euros(p.minimumCents)} par passage.` +
        (firstExample ? ` Exemple : ${firstExample.title.toLowerCase()}, ${firstExample.detail}, ${euros(firstExample.oneOffCents)}.` : ""),
    });
  }
  if (prices.formulas.length > 0) {
    items.push({
      question: "Est-ce moins cher avec un passage régulier ?",
      answer:
        `Oui : ${prices.formulas.map((f) => `${f.discountLabel} ${FREQUENCY_ADJECTIVE[f.frequency]}`).join(", ")}, sans engagement de durée.` +
        (prices.formulas.some((f) => f.fromSecond) ? " La remise s'applique dès le 2e passage." : ""),
    });
  }
  if (prices.taxCredit) {
    const ex = prices.taxCredit.featured;
    items.push({
      question: "Ai-je droit au crédit d'impôt ?",
      answer:
        "Oui si vous êtes un particulier et que nous lavons les vitres du logement où vous vivez : 50 % de crédit d'impôt, dans la limite des plafonds en vigueur. " +
        taxCreditExampleSentence(ex),
    });
  }
  if (p) {
    items.push({
      question: "Le devis est-il gratuit ?",
      answer: "Oui, gratuit et sans engagement. Une visite n'est proposée que si l'accès ou la hauteur l'exigent.",
    });
  }
  return items;
}
