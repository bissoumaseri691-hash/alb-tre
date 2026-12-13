import { describe, expect, it } from "vitest";
import { withDe } from "./french";

describe("« de » devant un nom propre", () => {
  it("élide devant une voyelle, contracte devant « Le » et « Les »", () => {
    expect(withDe("Albâtre")).toBe("d'Albâtre");
    expect(withDe("Écla Pro")).toBe("d'Écla Pro");
    expect(withDe("Le Fournil de la Forêt")).toBe("du Fournil de la Forêt");
    expect(withDe("Les Ateliers Martin")).toBe("des Ateliers Martin");
    expect(withDe("La Boutique")).toBe("de La Boutique");
    expect(withDe("Nettoyage Melun")).toBe("de Nettoyage Melun");
    expect(withDe("Hôtel du Parc")).toBe("de Hôtel du Parc");
  });
});
