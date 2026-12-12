import { describe, expect, it } from "vitest";
import { VERANDA_PAGE, verandaFaq, verandaPagePublished } from "./veranda";

describe("page « Nettoyage de véranda »", () => {
  it("publiée seulement pour une société de vitres qui lave les vitres des particuliers", () => {
    expect(verandaPagePublished(["vitres"])).toBe(true);
    expect(verandaPagePublished(["vitres", "vitres_professionnels"])).toBe(true);
    expect(verandaPagePublished(["vitres_professionnels"])).toBe(false);
    expect(verandaPagePublished(["vitres", "canape"])).toBe(false);
    expect(verandaPagePublished([])).toBe(false);
  });

  it("aucun montant écrit dans les textes : ils viennent du moteur", () => {
    expect(JSON.stringify(VERANDA_PAGE)).not.toMatch(/\d\s*€|€/);
  });

  it("FAQ : le prix du moteur, TTC d'abord, puis le reste à charge", () => {
    const faq = verandaFaq({ price: "198,00 €", priceHt: "180,00 €", after: "99,00 €" }, true);
    expect(faq[0].question).toBe("Combien coûte le nettoyage d'une véranda ?");
    expect(faq[0].answer).toContain("198,00 € TTC, soit 180,00 € hors taxes,");
    expect(faq[0].answer.indexOf("198,00 €")).toBeLessThan(faq[0].answer.indexOf("99,00 €"));
    expect(faq.some((q) => q.question.includes("crédit d'impôt"))).toBe(true);
  });

  it("FAQ sans forfait ni crédit d'impôt : devis sur photos, aucun montant", () => {
    const faq = verandaFaq(null, false);
    expect(faq[0].answer).toContain("chiffrée sur devis");
    expect(faq.map((q) => q.answer).join(" ")).not.toContain("€");
    expect(faq.some((q) => q.question.includes("crédit d'impôt"))).toBe(false);
  });

  it("FAQ en franchise de TVA : pas de mention TTC", () => {
    const faq = verandaFaq({ price: "180,00 €", priceHt: null, after: null }, false);
    expect(faq[0].answer).toContain("c'est un forfait : 180,00 € pour la véranda");
    expect(faq[0].answer).not.toContain("TTC");
  });
});
