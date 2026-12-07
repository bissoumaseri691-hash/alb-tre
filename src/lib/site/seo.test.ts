import { describe, expect, it } from "vitest";
import { internationalPhone, metaDescription } from "./seo";

describe("metaDescription", () => {
  it("garde la version la plus complète qui tient en 160 caractères", () => {
    expect(metaDescription([["Phrase un."], ["Phrase deux, longue."]])).toBe("Phrase un. Phrase deux, longue.");
  });

  it("raccourcit d'abord les derniers groupes, ignore les groupes vides", () => {
    const head = "a".repeat(120) + ".";
    const text = metaDescription([[head], [], ["Devis gratuit et sans engagement, photos bienvenues.", "Devis gratuit."]]);
    expect(text).toBe(`${head} Devis gratuit.`);
    expect(text.length).toBeLessThanOrEqual(160);
  });

  it("coupe au mot si rien ne tient", () => {
    const text = metaDescription([["mot ".repeat(60).trim()]]);
    expect(text.length).toBeLessThanOrEqual(160);
    expect(text.endsWith("mot…")).toBe(true);
  });
});

describe("internationalPhone", () => {
  it("numéros français au format international", () => {
    expect(internationalPhone("07 50 88 45 91")).toBe("+33750884591");
    expect(internationalPhone("+33 1 99 00 00 00")).toBe("+33199000000");
    expect(internationalPhone("0033 1 99 00 00 00")).toBe("+33199000000");
    expect(internationalPhone("12 34")).toBe("12 34");
    expect(internationalPhone(null)).toBeNull();
  });
});
