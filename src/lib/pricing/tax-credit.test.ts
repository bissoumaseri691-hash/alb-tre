import { describe, expect, it } from "vitest";
import { afterTaxCreditCents, taxCreditCents } from "./tax-credit";

describe("crédit d'impôt services à la personne", () => {
  it("50 % des sommes versées, le reste à charge complète exactement le prix", () => {
    expect(taxCreditCents(1000)).toBe(500);
    expect(afterTaxCreditCents(1000)).toBe(500);
    for (const ttc of [0, 1, 999, 5400, 12345]) expect(taxCreditCents(ttc) + afterTaxCreditCents(ttc)).toBe(ttc);
  });
});
