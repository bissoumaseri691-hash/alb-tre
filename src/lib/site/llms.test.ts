import { describe, expect, it } from "vitest";
import { SETTINGS_DEFAULTS } from "@/lib/settings";
import { buildSiteIdentity } from "./identity";
import { buildLlmsTxt } from "./llms";

const SITE = {
  nomZone: "Sud Seine-et-Marne",
  secteurs: [{ nom: "Secteur Fontainebleau", ville: "Fontainebleau", communes: ["77441"] }],
  afficherTarifs: false, whatsapp: "", devisSousHeures: 0, interventionWeekend: false, debutInterventions: null, afficherVideos: true,
};
const zone = { depotLabel: "Centre", depotLat: 48.47, depotLng: 2.68, radiusKm: 18 };

describe("llms.txt", () => {
  it("résume l'entreprise : titre, zone, contact, prestations, communes, questions", () => {
    const identity = buildSiteIdentity(
      { ...SETTINGS_DEFAULTS.societe, nom: "Albâtre", telephone: "01 99 00 00 00", lienPagesJaunes: "https://www.pagesjaunes.fr/pros/1" },
      zone,
      SITE,
    );
    const text = buildLlmsTxt({ identity, siteUrl: "https://albatre.fr", offered: ["vitres"], site: SITE });
    expect(text.startsWith("# Albâtre — Lavage de vitres à Fontainebleau\n")).toBe(true);
    expect(text).toContain("Zone d'intervention : Sud Seine-et-Marne, environ 18 km autour de Fontainebleau.");
    expect(text).toContain("- Téléphone : 01 99 00 00 00");
    expect(text).toContain("- [PagesJaunes](https://www.pagesjaunes.fr/pros/1)");
    expect(text).toContain("- [Lavage de vitres pour les particuliers](https://albatre.fr/prestations/lavage-vitres-particuliers)");
    expect(text).toContain("- [Nettoyage de véranda](https://albatre.fr/nettoyage-veranda) : Vitres lavées");
    expect(text).not.toContain("copropriete");
    expect(text).toContain("(https://albatre.fr/lavage-de-vitres/samois-sur-seine) : vitres face à la Seine");
    expect(text).toContain("**Le devis est-il payant ?**");
  });

  it("sans téléphone ni fiches : rien d'inventé", () => {
    const identity = buildSiteIdentity({ ...SETTINGS_DEFAULTS.societe, nom: "Albâtre" }, zone, SETTINGS_DEFAULTS.site);
    const text = buildLlmsTxt({ identity, siteUrl: "https://albatre.fr", offered: ["vitres"], site: SETTINGS_DEFAULTS.site });
    expect(text).not.toContain("Téléphone");
    expect(text).not.toContain("## Zone d'intervention");
    expect(text).not.toContain("## Tarifs");
  });

  it("tarifs seulement quand la page est publiée, chiffres tirés de la grille", () => {
    const identity = buildSiteIdentity({ ...SETTINGS_DEFAULTS.societe, nom: "Albâtre" }, zone, SITE);
    const prices = {
      particuliers: {
        audience: "particuliers" as const,
        rows: [{ item: "fenetres" as const, label: "Fenêtres", cents: 1000, htCents: 1000 }],
        minimumCents: 9000,
        oneOffMinimumCents: null,
        verandaCents: null,
        verandaHtCents: null,
        taxLabel: "TVA non applicable",
        vatRateBp: null,
      },
      pros: null,
      windowFromCents: 1000,
      formulas: [{ frequency: "trimestriel" as const, discountBp: 1000, discountLabel: "−10 %", fromSecond: false }],
      adjustments: [],
      travel: [],
      vatFranchise: true,
      examples: [],
      taxCredit: null,
    };
    const text = buildLlmsTxt({ identity, siteUrl: "https://albatre.fr", offered: ["vitres"], site: SITE, prices });
    expect(text).toContain("## Tarifs (TVA non applicable)");
    expect(text).toContain("- Particuliers : fenêtres 10 € (par vitre, intérieur et extérieur) ; minimum 90 € par passage.");
    expect(text).toContain("- [Tous les tarifs et des exemples chiffrés](https://albatre.fr/tarifs)");
    expect(text).not.toContain("crédit d'impôt");

    // Coopérative : particuliers TTC, professionnels sans TVA, crédit d'impôt avec son exemple et sa page.
    const example = { title: "Véranda", detail: "Le forfait, intérieur et extérieur", priceCents: 19_800, htCents: 18_000, creditCents: 9900, afterCents: 9900 };
    const withCredit = buildLlmsTxt({
      identity,
      siteUrl: "https://albatre.fr",
      offered: ["vitres"],
      site: SITE,
      prices: {
        ...prices,
        particuliers: { ...prices.particuliers, rows: [{ item: "fenetres" as const, label: "Fenêtres", cents: 1100, htCents: 1000 }], minimumCents: 9900, taxLabel: "TTC", vatRateBp: 1000 },
        pros: { ...prices.particuliers, audience: "pros" as const, minimumCents: 5000 },
        vatFranchise: false,
        taxCredit: { featured: example, examples: [example] },
      },
    });
    expect(withCredit).toContain("## Tarifs\n");
    expect(withCredit).toContain("- Particuliers (TTC) : fenêtres 11 € (par vitre, intérieur et extérieur) ; minimum 99 € par passage.");
    expect(withCredit).toContain("- Commerces et bureaux (TVA non applicable) : fenêtres 10 €");
    expect(withCredit).toContain("- Particuliers : crédit d'impôt de 50 % (services à la personne), dans la limite des plafonds en vigueur. Exemple : véranda (le forfait, intérieur et extérieur), 198 € TTC, dont 99 € de crédit d'impôt.");
    expect(withCredit).toContain("- [Le crédit d'impôt expliqué](https://albatre.fr/credit-impot)");
  });
});
