/**
 * Formules d'abonnement affichées sur le site (demande du dirigeant du 6 décembre 2026, sur le
 * modèle d'une offre concurrente) : 2 passages par an, 4 par an, 1 par mois.
 *
 * Aucune remise n'est écrite ici : elles viennent de la grille tarifaire des vitres
 * (`frequenceRemiseBp`, Réglages > Grille tarifaire), celle-là même qu'applique le moteur de prix
 * au devis. Sans grille, ou pour une fréquence sans remise, la formule n'est pas affichée : le
 * site ne promet jamais une remise que le devis n'appliquerait pas.
 */
import type { WindowFrequency } from "@/lib/domain";
import { formatPercent } from "@/lib/pricing/money";

/** Ordre d'affichage : du rythme le plus léger au plus soutenu. */
export const FORMULA_FREQUENCIES = ["semestriel", "trimestriel", "mensuel"] as const;
export type FormulaFrequency = (typeof FORMULA_FREQUENCIES)[number];

export type SiteFormula = {
  frequency: FormulaFrequency;
  /** Remise en points de base (1 000 = 10 %), lue dans la grille. */
  discountBp: number;
  /** « −10 % » (signe moins typographique). */
  discountLabel: string;
  /** La remise ne s'applique qu'à partir du 2e passage (réglage de la grille). */
  fromSecond: boolean;
};

/** « à chaque passage » ou « dès le 2e passage » : ce que le site dit de la remise des formules. */
export function formulaDiscountScope(formulas: readonly SiteFormula[]): string {
  return formulas.some((f) => f.fromSecond) ? "dès le 2e passage" : "à chaque passage";
}

export function isFormulaFrequency(value: unknown): value is FormulaFrequency {
  return typeof value === "string" && (FORMULA_FREQUENCIES as readonly string[]).includes(value);
}

/** Formules à afficher, d'après les remises de la grille ; [] sans grille ou sans remise. */
export function siteFormulas(remises: Readonly<Record<WindowFrequency, number>> | null | undefined, fromSecond = false): SiteFormula[] {
  if (!remises) return [];
  return FORMULA_FREQUENCIES.flatMap((frequency) => {
    const bp = remises[frequency];
    // Une remise nulle, négative ou totale n'est pas une offre à afficher.
    if (!Number.isInteger(bp) || bp <= 0 || bp >= 10_000) return [];
    return [{ frequency, discountBp: bp, discountLabel: `−${formatPercent(bp)}`, fromSecond }];
  });
}

/** `?frequence=trimestriel` : rythme présélectionné dans le formulaire vitres. */
export function preselectedFrequency(raw: string | string[] | undefined): FormulaFrequency | undefined {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return isFormulaFrequency(value) ? value : undefined;
}
