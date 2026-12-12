import { describe, expect, it } from "vitest";
import { sitePageLabel } from "./pages";

describe("nom des pages du site", () => {
  it("traduit les chemins connus et garde les autres tels quels", () => {
    expect(sitePageLabel("/")).toBe("Accueil");
    expect(sitePageLabel("/demande")).toBe("Formulaire de devis");
    expect(sitePageLabel("/tarifs")).toBe("Tarifs");
    expect(sitePageLabel("/credit-impot/")).toBe("Crédit d'impôt");
    expect(sitePageLabel("/nettoyage-veranda")).toBe("Nettoyage de véranda");
    expect(sitePageLabel("/lavage-de-vitres")).toBe("Zone d'intervention");
    expect(sitePageLabel("/lavage-de-vitres/le-mee-sur-seine/")).toBe("Page commune : Le Mée-sur-Seine");
    expect(sitePageLabel("/prestations/lavage-vitres-copropriete")).toBe("Prestation : Copropriétés");
    expect(sitePageLabel("/lavage-de-vitres/inconnue")).toBe("/lavage-de-vitres/inconnue");
  });
});
