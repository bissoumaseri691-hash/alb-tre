import { describe, expect, it } from "vitest";
import { SERVICE_KEYS } from "@/lib/domain";
import { serviceOptionsFor } from "@/lib/forms/shared";
import { COMMITMENTS, SERVICE_GROUPS, TAX_CREDIT_COPY, THEME_COPY, faqFor, heroCommitments, siteTheme, visibleGroups } from "./site";

const VITRES = ["vitres", "vitres_professionnels", "vitres_copropriete"];

describe("contenu du site selon les prestations proposées", () => {
  it("chaque prestation du catalogue a sa place dans exactement un groupe du site", () => {
    const keys = SERVICE_GROUPS.flatMap((g) => g.services.map((s) => s.key));
    expect([...keys].sort()).toEqual([...SERVICE_KEYS].sort());
  });

  it("vitres seulement : trois groupes « vitres », thème vitres, FAQ des vitres", () => {
    expect(visibleGroups(VITRES).map((g) => g.id)).toEqual(["vitres-particuliers", "vitres-professionnels", "vitres-copropriete"]);
    expect(siteTheme(VITRES)).toBe("vitres");
    expect(faqFor("vitres").some((f) => f.question.includes("intérieur et l'extérieur"))).toBe(true);
  });

  it("tout le catalogue : thème nettoyage ; un groupe n'affiche que ses prestations proposées", () => {
    expect(siteTheme(SERVICE_KEYS)).toBe("nettoyage");
    expect(visibleGroups(["canape", "vitres"]).find((g) => g.id === "textiles")?.services.map((s) => s.key)).toEqual(["canape"]);
    expect(faqFor("nettoyage").some((f) => f.theme === "vitres")).toBe(false);
  });

  it("formulaires : seulement les prestations proposées, puis « Autre »", () => {
    expect(serviceOptionsFor(VITRES).map((o) => o.value)).toEqual([...VITRES, "autre"]);
  });
});

describe("haut de l'accueil", () => {
  it("vitres : titre choisi par le dirigeant, intitulé du métier gardé pour les moteurs de recherche", () => {
    expect(THEME_COPY.vitres.heroHeadline).toBe("Des vitres impeccables");
    expect(THEME_COPY.vitres.searchHeadline).toBe("Laveur de vitres");
    expect(THEME_COPY.vitres.heroEyebrow).toBe("Laveur de vitres");
    expect(THEME_COPY.nettoyage.heroEyebrow).toBeNull();
  });

  it("engagements : la remise des formules n'est annoncée que si des formules existent", () => {
    const withFormulas = heroCommitments("vitres", { formulas: true });
    const without = heroCommitments("vitres", { formulas: false });
    expect(withFormulas).toHaveLength(3);
    expect(withFormulas.map((c) => c.text).join(" ")).toContain("remise");
    expect(without.map((c) => c.text).join(" ")).not.toContain("remise");
    expect(heroCommitments("nettoyage", { formulas: true })).toBe(COMMITMENTS);
    // Garantie réglée : la promesse des publicités remplace « un suivi de bout en bout », et la FAQ l'explique.
    const guaranteed = heroCommitments("vitres", { formulas: true, guarantee: true });
    expect(guaranteed).toHaveLength(3);
    expect(guaranteed[1]).toMatchObject({ title: "Zéro trace garanti" });
    expect(guaranteed[1].text).toContain("nous repassons gratuitement");
    expect(withFormulas.some((c) => c.title.includes("Zéro trace"))).toBe(false);
    expect(faqFor("vitres", { guarantee: true }).some((f) => f.question.includes("reste une trace"))).toBe(true);
    expect(faqFor("vitres").some((f) => f.question.includes("reste une trace"))).toBe(false);
    expect(faqFor("vitres").some((f) => f.question.includes("s'il pleut"))).toBe(true);
    expect(faqFor("nettoyage", { guarantee: true }).some((f) => f.question.includes("trace") || f.question.includes("pleut"))).toBe(false);
    // Délai du devis, portée de la remise et week-end : annoncés seulement s'ils sont réglés.
    expect(withFormulas[0].title).toBe("Devis gratuit en 2 minutes");
    expect(heroCommitments("vitres", { formulas: true, quoteWithinHours: 24 })[0].title).toBe("Devis gratuit sous 24 h");
    expect(withFormulas[2].text).toContain("remise à chaque passage");
    expect(heroCommitments("vitres", { formulas: true, discountScope: "dès le 2e passage" })[2].text).toContain("remise dès le 2e passage");
    expect(faqFor("vitres").some((f) => f.question.includes("week-end"))).toBe(false);
    expect(faqFor("vitres", { weekend: true }).some((f) => f.question.includes("week-end"))).toBe(true);
    // Rendez-vous et intervention ne sont pas forcément assurés par la même personne : on ne le promet pas.
    for (const c of [...withFormulas, ...COMMITMENTS]) expect(`${c.title} ${c.text}`).not.toMatch(/même personne|seul interlocuteur|un interlocuteur/i);
  });
});

describe("crédit d'impôt", () => {
  const all = [TAX_CREDIT_COPY.title, TAX_CREDIT_COPY.intro, TAX_CREDIT_COPY.heroNote, ...TAX_CREDIT_COPY.conditions, ...TAX_CREDIT_COPY.steps.flatMap((s) => [s.title, s.text])].join(" ");

  it("rappelle les limites : particuliers à domicile, plafonds, hors locaux pros et parties communes", () => {
    expect(TAX_CREDIT_COPY.rate).toBe("50\u00a0%");
    expect(all).toContain("particuliers");
    expect(all).toContain("plafonds");
    expect(all).toContain("parties communes de copropriété");
  });

  it("aucune promesse non tenue par le site (avance immédiate, délai, « gratuit »)", () => {
    expect(all).not.toMatch(/avance immédiate|immédiat|sous \d|gratuit/i);
    expect(TAX_CREDIT_COPY.sourceUrl).toMatch(/^https:\/\/www\.impots\.gouv\.fr\//);
  });
});
