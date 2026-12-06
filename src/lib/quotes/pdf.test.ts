import { describe, expect, it } from "vitest";
import { quoteConditions } from "./pdf";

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
