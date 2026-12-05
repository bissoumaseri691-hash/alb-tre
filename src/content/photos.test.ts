import { describe, expect, it } from "vitest";
import { SITE_PHOTOS, photoForService, photosForCards } from "./photos";
import { SERVICE_PAGES } from "./services";
import { SERVICE_GROUPS } from "./site";

describe("photos du site", () => {
  it("chaque page de prestation a sa propre photo", () => {
    const photos = SERVICE_PAGES.map((p) => photoForService(p.service));
    expect(photos.every((p) => p !== null)).toBe(true);
    expect(new Set(photos).size).toBe(SERVICE_PAGES.length);
  });

  it("textes alternatifs descriptifs, distincts et sans nom de société", () => {
    const alts = Object.values(SITE_PHOTOS).map((p) => p.alt);
    expect(new Set(alts).size).toBe(alts.length);
    for (const alt of alts) {
      expect(alt.length).toBeGreaterThan(30);
      expect(alt.toLowerCase()).not.toContain("albâtre");
    }
  });

  it("cadrage CSS valide", () => {
    for (const photo of Object.values(SITE_PHOTOS)) expect(photo.position).toMatch(/^\d{1,3}% \d{1,3}%$/);
  });

  it("cartes : toutes avec photo ou aucune", () => {
    const vitres = SERVICE_GROUPS.filter((g) => g.theme === "vitres").map((g) => g.services[0].key);
    expect(photosForCards(vitres)).toHaveLength(3);
    // Catalogue mélangé (vitres + fin de chantier) : pas de photo plutôt que des cartes inégales.
    expect(photosForCards([...vitres, "fin_de_chantier"])).toBeNull();
    expect(photosForCards([])).toBeNull();
  });
});
