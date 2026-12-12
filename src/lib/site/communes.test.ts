import { describe, expect, it } from "vitest";
import { SETTINGS_DEFAULTS, type SettingValue } from "@/lib/settings";
import { ZONE_PATH, communePath, findPublishedCommune, nearbyCommunes, publishedCommunes, sectorsWithPages } from "./communes";
import { sitemapEntries } from "./sitemap";

const SITE: SettingValue<"site"> = {
  nomZone: "Sud Seine-et-Marne",
  secteurs: [
    // 99999 : commune sans texte, ignorée ; 77186 en double : gardée une seule fois.
    { nom: "Secteur Melun", ville: "Melun", communes: ["77288", "77285", "99999", "77186"] },
    { nom: "Secteur Fontainebleau", ville: "Fontainebleau", communes: ["77186", "77014", "77316"] },
    { nom: "Secteur vide", ville: "Nulle part", communes: ["99998"] },
  ],
  afficherTarifs: false, whatsapp: "", devisSousHeures: 0, interventionWeekend: false, debutInterventions: null, afficherVideos: true,
};

describe("communes publiées", () => {
  it("garde les communes qui ont un texte, sans doublon ni secteur vide", () => {
    expect(sectorsWithPages(SITE).map((s) => [s.name, s.communes.map((c) => c.slug)])).toEqual([
      ["Secteur Melun", ["melun", "le-mee-sur-seine", "fontainebleau"]],
      ["Secteur Fontainebleau", ["avon", "moret-loing-et-orvanne"]],
    ]);
    expect(publishedCommunes(SETTINGS_DEFAULTS.site)).toEqual([]);
  });

  it("trouve une commune publiée par son adresse, avec son secteur", () => {
    expect(findPublishedCommune(SITE, "avon")?.sector.name).toBe("Secteur Fontainebleau");
    expect(findPublishedCommune(SITE, "barbizon")).toBeNull();
    expect(communePath({ slug: "avon" })).toBe(`${ZONE_PATH}/avon`);
  });

  it("propose les communes les plus proches", () => {
    const all = publishedCommunes(SITE);
    const avon = all.find((c) => c.slug === "avon");
    if (!avon) throw new Error("Avon attendue");
    expect(nearbyCommunes(avon, all, 2).map((c) => c.slug)).toEqual(["fontainebleau", "moret-loing-et-orvanne"]);
  });
});

describe("plan du site", () => {
  it("liste l'accueil, les prestations proposées, la zone et ses communes", () => {
    const paths = sitemapEntries({ offered: ["vitres", "vitres_copropriete"], site: SITE }).map((e) => e.path);
    expect(paths).toEqual([
      "/",
      "/demande",
      "/prestations/lavage-vitres-particuliers",
      "/prestations/lavage-vitres-copropriete",
      ZONE_PATH,
      `${ZONE_PATH}/melun`,
      `${ZONE_PATH}/le-mee-sur-seine`,
      `${ZONE_PATH}/fontainebleau`,
      `${ZONE_PATH}/avon`,
      `${ZONE_PATH}/moret-loing-et-orvanne`,
      "/confidentialite",
    ]);
  });

  it("page Tarifs seulement quand elle est publiée", () => {
    expect(sitemapEntries({ offered: ["vitres"], site: SITE }).map((e) => e.path)).not.toContain("/tarifs");
    expect(sitemapEntries({ offered: ["vitres"], site: SITE, pricesPage: true }).map((e) => e.path).slice(0, 3)).toEqual(["/", "/demande", "/tarifs"]);
  });

  it("page Crédit d'impôt seulement quand elle est publiée", () => {
    expect(sitemapEntries({ offered: ["vitres"], site: SITE, pricesPage: true }).map((e) => e.path)).not.toContain("/credit-impot");
    expect(sitemapEntries({ offered: ["vitres"], site: SITE, pricesPage: true, taxCreditPage: true }).map((e) => e.path).slice(0, 4)).toEqual(["/", "/demande", "/tarifs", "/credit-impot"]);
  });

  it("page Nettoyage de véranda seulement quand elle est publiée", () => {
    expect(sitemapEntries({ offered: ["vitres"], site: SITE }).map((e) => e.path)).not.toContain("/nettoyage-veranda");
    expect(sitemapEntries({ offered: ["vitres"], site: SITE, taxCreditPage: true, verandaPage: true }).map((e) => e.path).slice(0, 4)).toEqual(["/", "/demande", "/credit-impot", "/nettoyage-veranda"]);
  });

  it("sans prestation de vitres, ni zone ni communes", () => {
    const paths = sitemapEntries({ offered: ["canape"], site: SITE }).map((e) => e.path);
    expect(paths).toEqual(["/", "/demande", "/confidentialite"]);
  });
});
