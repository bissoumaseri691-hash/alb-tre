import { describe, expect, it } from "vitest";
import { SETTINGS_DEFAULTS } from "@/lib/settings";
import { computeCostMicroEur, resolveModelPrice } from "./cost";

describe("computeCostMicroEur — coût exact en micro-euros", () => {
  it("calcule (entrée × prix + sortie × prix) × taux, en entier", () => {
    // 1 000 jetons à 0,10 $/MTok + 500 jetons à 0,50 $/MTok = 350 µ$ ; × 0,92 = 322 µ€.
    expect(computeCostMicroEur({ inputTokens: 1000, outputTokens: 500 }, { entreeUsdParMtok: 0.1, sortieUsdParMtok: 0.5 }, 0.92)).toBe(322);
  });

  it("évite le piège des flottants (500 × 0,1 × 1,1 = 55,00000000000001 en flottant)", () => {
    expect(500 * 0.1 * 1.1).not.toBe(55); // le piège existe bien : un arrondi naïf donnerait 56
    expect(computeCostMicroEur({ inputTokens: 500, outputTokens: 0 }, { entreeUsdParMtok: 0.1, sortieUsdParMtok: 0.5 }, 1.1)).toBe(55);
    expect(computeCostMicroEur({ inputTokens: 900, outputTokens: 0 }, { entreeUsdParMtok: 0.1, sortieUsdParMtok: 0.5 }, 1.1)).toBe(99);
  });

  it("arrondit à l'entier supérieur (on ne sous-estime jamais une dépense)", () => {
    // 1 jeton à 0,10 $/MTok × 0,92 = 0,092 µ€ -> 1 µ€.
    expect(computeCostMicroEur({ inputTokens: 1, outputTokens: 0 }, { entreeUsdParMtok: 0.1, sortieUsdParMtok: 0.5 }, 0.92)).toBe(1);
    // 3 jetons à 1 $/MTok × 0,92 = 2,76 µ€ -> 3 µ€.
    expect(computeCostMicroEur({ inputTokens: 3, outputTokens: 0 }, { entreeUsdParMtok: 1, sortieUsdParMtok: 5 }, 0.92)).toBe(3);
    // 7 jetons de sortie à 15 $/MTok × 0,92 = 96,6 µ€ -> 97 µ€.
    expect(computeCostMicroEur({ inputTokens: 0, outputTokens: 7 }, { entreeUsdParMtok: 3, sortieUsdParMtok: 15 }, 0.92)).toBe(97);
  });

  it("renvoie exactement 0 pour 0 jeton, et un entier sûr pour de gros volumes", () => {
    expect(computeCostMicroEur({ inputTokens: 0, outputTokens: 0 }, { entreeUsdParMtok: 3, sortieUsdParMtok: 15 }, 0.92)).toBe(0);
    // 1 million de jetons d'entrée et de sortie, Sonnet 5.5 au tarif par défaut : (2 + 10) $ × 0,92 = 11,04 €.
    const cost = computeCostMicroEur(
      { inputTokens: 1_000_000, outputTokens: 1_000_000 },
      SETTINGS_DEFAULTS.ia.prixModeles["claude-sonnet-5-5"],
      SETTINGS_DEFAULTS.ia.tauxUsdEur,
    );
    expect(cost).toBe(11_040_000);
    expect(Number.isSafeInteger(cost)).toBe(true);
  });

  it("accepte des tarifs très petits ou en notation scientifique", () => {
    // 1e-7 $/MTok × 10 000 000 jetons = 1 µ$ ; × 1 = 1 µ€.
    expect(computeCostMicroEur({ inputTokens: 10_000_000, outputTokens: 0 }, { entreeUsdParMtok: 1e-7, sortieUsdParMtok: 0 }, 1)).toBe(1);
    expect(computeCostMicroEur({ inputTokens: 3, outputTokens: 0 }, { entreeUsdParMtok: 1e-7, sortieUsdParMtok: 0 }, 1)).toBe(1);
  });

  it("refuse des jetons ou tarifs invalides", () => {
    const price = { entreeUsdParMtok: 1, sortieUsdParMtok: 5 };
    expect(() => computeCostMicroEur({ inputTokens: -1, outputTokens: 0 }, price, 0.92)).toThrow(RangeError);
    expect(() => computeCostMicroEur({ inputTokens: 1.5, outputTokens: 0 }, price, 0.92)).toThrow(RangeError);
    expect(() => computeCostMicroEur({ inputTokens: 1, outputTokens: 0 }, { entreeUsdParMtok: Number.NaN, sortieUsdParMtok: 1 }, 0.92)).toThrow(RangeError);
    expect(() => computeCostMicroEur({ inputTokens: 1, outputTokens: 0 }, price, -1)).toThrow(RangeError);
  });
});

describe("resolveModelPrice — tarif d'un modèle", () => {
  const prices = {
    "claude-haiku-5-5": { entreeUsdParMtok: 0.1, sortieUsdParMtok: 0.5 },
    "claude-sonnet-5-5": { entreeUsdParMtok: 2, sortieUsdParMtok: 10 },
    "modele-cher-en-entree": { entreeUsdParMtok: 5, sortieUsdParMtok: 1 },
  };

  it("trouve le tarif exact", () => {
    expect(resolveModelPrice(prices, ["claude-haiku-5-5"])).toEqual({
      price: prices["claude-haiku-5-5"],
      source: "exact",
      matchedModel: "claude-haiku-5-5",
    });
  });

  it("essaie les candidats dans l'ordre, puis une version datée par préfixe", () => {
    expect(resolveModelPrice(prices, ["inconnu", "claude-sonnet-5-5"])?.matchedModel).toBe("claude-sonnet-5-5");
    const dated = resolveModelPrice(prices, ["claude-haiku-5-5-20261001"]);
    expect(dated?.source).toBe("prefixe");
    expect(dated?.price).toEqual(prices["claude-haiku-5-5"]);
  });

  it("modèle inconnu : tarif le plus cher configuré (jamais 0)", () => {
    const resolved = resolveModelPrice(prices, ["claude-inconnu-9"]);
    expect(resolved?.source).toBe("plus_cher");
    expect(resolved?.price).toEqual({ entreeUsdParMtok: 5, sortieUsdParMtok: 10 });
  });

  it("aucun tarif configuré : null", () => {
    expect(resolveModelPrice({}, ["claude-haiku-5-5"])).toBeNull();
  });
});
