import { describe, expect, it } from "vitest";
import { SERVICE_KEYS } from "@/lib/domain";
import { serviceOptionsFor } from "@/lib/forms/shared";
import {
  COMMITMENTS,
  SERVICE_GROUPS,
  TAX_CREDIT_COPY,
  TAX_CREDIT_PAGE,
  THEME_COPY,
  faqFor,
  heroCommitments,
  siteTheme,
  taxCreditFaq,
  taxCreditPartner,
  taxCreditSteps,
  taxCreditWays,
  visibleGroups,
} from "./site";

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
  const facts = { company: "Vitres Exemple", declaration: "SAP123456789", cooperative: "Coop Exemple", advance: true };
  const flat = (ways: ReturnType<typeof taxCreditWays>) => ways.flatMap((w) => [w.title, w.promise, ...w.steps, w.note ?? ""]).join(" ");
  const home = [TAX_CREDIT_COPY.title, TAX_CREDIT_COPY.intro, ...TAX_CREDIT_COPY.conditions, TAX_CREDIT_COPY.excluded].join(" ");

  it("rappelle les limites : particuliers à domicile, plafond, hors locaux pros et parties communes", () => {
    expect(home).toContain("particuliers");
    expect(home).toContain("12 000 €");
    expect(home).toContain("parties communes de copropriété");
    expect(TAX_CREDIT_PAGE.who.no.join(" ")).toMatch(/commerces.*bureaux.*copropriété/);
    expect(TAX_CREDIT_PAGE.who.no.join(" ")).toContain("donnez en location");
    expect(TAX_CREDIT_PAGE.who.yes.join(" ")).toContain("autrement qu'en espèces");
    expect(TAX_CREDIT_COPY.sourceUrl).toMatch(/^https:\/\/www\.impots\.gouv\.fr\//);
  });

  it("l'avance immédiate n'est annoncée que si elle est proposée (réglage)", () => {
    const without = [...taxCreditSteps(false).flatMap((s) => [s.title, s.text]), flat(taxCreditWays({ cooperative: null, advance: false })), ...taxCreditFaq({ advance: false }).map((f) => f.answer)].join(" ");
    expect(`${home} ${without}`).not.toMatch(/avance immédiate/i);
    expect(taxCreditWays({ cooperative: null, advance: false })).toHaveLength(1);
    const ways = taxCreditWays(facts);
    expect(ways.map((w) => w.title)).toEqual(["Avec l'avance immédiate", "Sans l'avance immédiate"]);
    expect(flat(ways)).toContain("votre espace client Coop Exemple");
    expect(ways[0].note).toMatch(/APA.*PCH/);
    expect(taxCreditSteps(true).map((s) => s.text).join(" ")).toContain("avance immédiate");
    expect(taxCreditFaq({ advance: true }).map((f) => f.answer).join(" ")).toContain("avance immédiate");
  });

  it("coopérative : son nom et son numéro viennent des réglages, la société reste celle qui intervient", () => {
    const partner = taxCreditPartner(facts);
    expect(partner.title).toBe("Vitres Exemple et la coopérative Coop Exemple");
    expect(partner.intro).toContain("membre de la coopérative Coop Exemple, déclarée sous le numéro SAP123456789");
    expect(partner.points.map((p) => p.title)).toEqual(["Qui vient chez vous ?", "Qui établit le devis et la facture ?", "À qui réglez-vous ?", "Qui vous envoie l'attestation fiscale ?"]);
    expect(partner.notes.join(" ")).toMatch(/mode prestataire/);
    expect(partner.notes.join(" ")).toContain("TVA à 10 %");
    // Déclaration en propre : pas de coopérative, pas de TVA annoncée.
    const own = taxCreditPartner({ ...facts, cooperative: null });
    expect(own.intro).toContain("Vitres Exemple est déclarée sous le numéro SAP123456789");
    expect(own.points).toEqual([]);
    expect(own.notes.join(" ")).not.toContain("TVA");
  });

  it("aucun texte ne nomme une entreprise ni une coopérative réelle, ni ne donne de prix", () => {
    const all = JSON.stringify([TAX_CREDIT_COPY, TAX_CREDIT_PAGE, taxCreditSteps(true), taxCreditSteps(false), taxCreditWays({ cooperative: null, advance: true }), taxCreditFaq({ advance: true })]);
    expect(all).not.toMatch(/unipros|albâtre|albatre/i);
    // Seuls les plafonds légaux et le seuil du devis obligatoire sont chiffrés en euros.
    expect([...all.matchAll(/(\d[\d  ]*) €/g)].map((m) => m[1].replace(/[  ]/g, ""))).toEqual(expect.arrayContaining(["12000", "1500", "15000", "100", "6000"]));
    expect([...all.matchAll(/(\d[\d  ]*) €/g)].every((m) => ["12000", "1500", "15000", "100", "6000"].includes(m[1].replace(/[  ]/g, "")))).toBe(true);
  });

  it("question de l'accueil : seulement si le crédit d'impôt est activé", () => {
    expect(faqFor("vitres").some((f) => f.question.includes("crédit d'impôt"))).toBe(false);
    expect(faqFor("vitres", { taxCredit: true }).some((f) => f.question.includes("crédit d'impôt"))).toBe(true);
    expect(faqFor("nettoyage", { taxCredit: true }).some((f) => f.question.includes("crédit d'impôt"))).toBe(false);
  });
});
