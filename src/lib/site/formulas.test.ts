import { describe, expect, it } from "vitest";
import { FORMULA_FREQUENCIES, formulaDiscountScope, isFormulaFrequency, preselectedFrequency, siteFormulas } from "./formulas";

const remises = { une_fois: 0, mensuel: 1500, trimestriel: 1000, semestriel: 500 };

describe("siteFormulas", () => {
  it("affiche les trois formules dans l'ordre, avec la remise de la grille", () => {
    expect(siteFormulas(remises)).toEqual([
      { frequency: "semestriel", discountBp: 500, discountLabel: "−5 %", fromSecond: false },
      { frequency: "trimestriel", discountBp: 1000, discountLabel: "−10 %", fromSecond: false },
      { frequency: "mensuel", discountBp: 1500, discountLabel: "−15 %", fromSecond: false },
    ]);
  });

  it("n'affiche rien sans grille", () => {
    expect(siteFormulas(null)).toEqual([]);
    expect(siteFormulas(undefined)).toEqual([]);
  });

  it("n'affiche jamais une formule sans remise, ni une remise invalide", () => {
    expect(siteFormulas({ ...remises, semestriel: 0 }).map((f) => f.frequency)).toEqual(["trimestriel", "mensuel"]);
    expect(siteFormulas({ ...remises, mensuel: 10_000 }).map((f) => f.frequency)).toEqual(["semestriel", "trimestriel"]);
    expect(siteFormulas({ ...remises, trimestriel: 12.5 }).map((f) => f.frequency)).toEqual(["semestriel", "mensuel"]);
    expect(siteFormulas({ une_fois: 500, mensuel: 0, trimestriel: 0, semestriel: 0 })).toEqual([]);
  });

  it("garde les décimales d'une remise non entière en pourcentage", () => {
    expect(siteFormulas({ ...remises, trimestriel: 1250 })[1].discountLabel).toBe("−12,5 %");
  });
});

describe("preselectedFrequency", () => {
  it("lit le paramètre d'adresse", () => {
    expect(preselectedFrequency("trimestriel")).toBe("trimestriel");
    expect(preselectedFrequency(["mensuel", "semestriel"])).toBe("mensuel");
  });

  it("ignore une valeur inconnue ou « une fois »", () => {
    expect(preselectedFrequency("une_fois")).toBeUndefined();
    expect(preselectedFrequency("hebdo")).toBeUndefined();
    expect(preselectedFrequency(undefined)).toBeUndefined();
  });

  it("reconnaît exactement les fréquences des formules", () => {
    expect(FORMULA_FREQUENCIES.every(isFormulaFrequency)).toBe(true);
    expect(isFormulaFrequency(42)).toBe(false);
  });
});

describe("portée de la remise", () => {
  it("« à chaque passage » par défaut, « dès le 2e passage » si la grille le règle", () => {
    const remises = { une_fois: 0, semestriel: 500, trimestriel: 1000, mensuel: 1500 };
    expect(formulaDiscountScope(siteFormulas(remises))).toBe("à chaque passage");
    const fromSecond = siteFormulas(remises, true);
    expect(fromSecond.every((f) => f.fromSecond)).toBe(true);
    expect(formulaDiscountScope(fromSecond)).toBe("dès le 2e passage");
    expect(formulaDiscountScope([])).toBe("à chaque passage");
  });
});
