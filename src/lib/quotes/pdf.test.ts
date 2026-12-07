import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { addressLines, quoteConditions, quoteLegalLines, wrapText } from "./pdf";

const base = {
  validiteJours: 30,
  dateValidite: "2027-01-05",
  conditionsPaiement: "Paiement à la fin de l'intervention, par virement instantané ou en espèces.",
  societe: { assuranceRcPro: "" },
};

describe("quoteConditions", () => {
  it("sans assurance renseignée : pas de ligne d'assurance, rien à compléter", () => {
    const lines = quoteConditions(base);
    expect(lines).toEqual([
      "Devis valable 30 jours, jusqu'au 05/01/2027.",
      "Conditions de paiement : Paiement à la fin de l'intervention, par virement instantané ou en espèces.",
    ]);
    expect(lines.join(" ")).not.toContain("[à compléter]");
  });

  it("avec assurance : la mention est imprimée", () => {
    const lines = quoteConditions({ ...base, societe: { assuranceRcPro: "  Assureur X, contrat n° 123  " } });
    expect(lines.at(-1)).toBe("Assurance responsabilité civile professionnelle : Assureur X, contrat n° 123");
  });

  it("conditions de paiement vides : « [à compléter] » bien visible", () => {
    expect(quoteConditions({ ...base, conditionsPaiement: "  " })[1]).toBe("Conditions de paiement : [à compléter]");
  });
});

describe("quoteLegalLines (pied de page)", () => {
  const societe = {
    nom: "Albâtre",
    raisonSociale: "Seri BISSOUMA EI",
    formeJuridique: "Entrepreneur individuel (micro-entreprise)",
    siret: "918 771 320 00036",
    rcs: "Inscrit au Registre national des entreprises (RNE), SIREN 918 771 320",
    siteWeb: "https://alb-tre-nniinn.vercel.app/",
  };

  it("identité complète : raison sociale, forme, SIRET, immatriculation, site sans https", () => {
    expect(quoteLegalLines(societe)).toEqual([
      "Seri BISSOUMA EI · Entrepreneur individuel (micro-entreprise) · SIRET 918 771 320 00036",
      "Inscrit au Registre national des entreprises (RNE), SIREN 918 771 320 · alb-tre-nniinn.vercel.app",
    ]);
  });

  it("SIRET vide : « [à compléter] » ; sans raison sociale, le nom commercial", () => {
    const lines = quoteLegalLines({ ...societe, raisonSociale: " ", siret: "", rcs: "", siteWeb: "" });
    expect(lines).toEqual(["Albâtre · Entrepreneur individuel (micro-entreprise) · SIRET [à compléter]"]);
  });
});

describe("addressLines", () => {
  it("passe à la ligne avant le code postal", () => {
    expect(addressLines("41G avenue de Corbeil, 77000 Melun")).toBe("41G avenue de Corbeil\n77000 Melun");
    expect(addressLines("12 rue des Lilas, bâtiment B, 77000 Melun")).toBe("12 rue des Lilas, bâtiment B\n77000 Melun");
  });

  it("sans code postal précédé d'une virgule : inchangée", () => {
    expect(addressLines("77300 Fontainebleau")).toBe("77300 Fontainebleau");
    expect(addressLines("  ")).toBe("");
  });
});

describe("wrapText", () => {
  it("« [à compléter] » n'est jamais coupé (il doit rester repérable, en rouge)", async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const text = "Le client peut recourir gratuitement au médiateur de la consommation : [à compléter].";
    for (let width = 60; width <= 400; width += 7) {
      const lines = wrapText(font, text, 9, width);
      expect(lines.some((l) => l.includes("[à compléter]."))).toBe(true);
    }
  });
});
