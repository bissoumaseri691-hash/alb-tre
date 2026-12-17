import { describe, expect, it } from "vitest";
import type { PricingConfig, StoredWindowGrid, WindowGrid } from "@/lib/pricing";
import { communePriceFaq, euros, pricesFaq, publicPrices, verandaTaxCreditExample } from "./prices";

/** Grille de test (forme de la grille réelle des vitres). */
function grid(overrides: Partial<WindowGrid> = {}): WindowGrid {
  return {
    articles: {
      fenetres: { prixCents: 1000, minutes: 8 },
      portesFenetres: { prixCents: 1500, minutes: 12 },
      baies: { prixCents: 2500, minutes: 18 },
      fenetresToit: { prixCents: 1200, minutes: 10 },
      vitrines: null,
      portesVitrees: null,
      entrees: null,
    },
    cotesBp: { les_deux: 10_000, exterieur: 6000, interieur: 5000 },
    salissureBp: { leger: 10_000, standard: 10_000, tres_sale: 12_500 },
    petitsCarreauxBp: 5000,
    encadrementsBp: 2000,
    veranda: { prixCents: 16_000, minutes: 90 },
    hauteurBp: { plain_pied: 0, un_etage: 0, plusieurs_etages: null },
    etageSansAscenseur: { aPartirDe: 3, parEtageCents: 500 },
    frequenceRemiseBp: { une_fois: 0, semestriel: 500, trimestriel: 1000, mensuel: 1500 },
    visiteAuDelaDeVitres: null,
    ...overrides,
  };
}

const PARTICULIERS: StoredWindowGrid = { grid: grid(), minimumCents: 9000 };
const PROS: StoredWindowGrid = {
  grid: grid({
    articles: {
      fenetres: { prixCents: 1000, minutes: 8 },
      portesFenetres: null,
      baies: null,
      fenetresToit: null,
      vitrines: { prixCents: 2000, minutes: 10 },
      portesVitrees: { prixCents: 1000, minutes: 6 },
      entrees: null,
    },
    veranda: null,
    visiteAuDelaDeVitres: 30,
  }),
  minimumCents: 5000,
};

function config(overrides: Partial<PricingConfig> = {}): PricingConfig {
  return {
    tvaMode: "franchise",
    tauxTvaParticulierBp: 2000,
    tauxTvaProBp: 2000,
    plancherHoraireCents: 2600,
    seuilDeuxAgentsMinutes: 240,
    sap: { actif: false, numeroDeclaration: "" },
    travelFees: { tranches: [] },
    ...overrides,
  };
}

describe("publicPrices", () => {
  it("sans grille des particuliers : aucune page", () => {
    expect(publicPrices({ particuliers: null, pros: PROS, config: config() })).toBeNull();
  });

  it("prix par vitre lus dans la grille, minimum, véranda et « dès » la fenêtre", () => {
    const p = publicPrices({ particuliers: PARTICULIERS, pros: PROS, config: config() });
    expect(p?.particuliers?.rows.map((r) => [r.item, r.cents])).toEqual([
      ["fenetres", 1000],
      ["portesFenetres", 1500],
      ["baies", 2500],
      ["fenetresToit", 1200],
    ]);
    expect(p?.particuliers).toMatchObject({ minimumCents: 9000, verandas: [{ kind: "parois", label: "Véranda sans le toit, jusqu'à 12 m²", cents: 16_000, htCents: 16_000 }], taxLabel: "TVA non applicable, art. 293 B du CGI" });
    expect(p?.pros?.rows.map((r) => r.item)).toEqual(["fenetres", "vitrines", "portesVitrees"]);
    expect(p?.pros?.verandas).toEqual([]);
    expect(p?.windowFromCents).toBe(1000);
    expect(p?.vatFranchise).toBe(true);
  });

  it("formules et ajustements tirés de la grille", () => {
    const p = publicPrices({ particuliers: PARTICULIERS, pros: null, config: config() });
    expect(p?.formulas.map((f) => f.discountLabel)).toEqual(["−5 %", "−10 %", "−15 %"]);
    expect(p?.adjustments).toEqual([
      { label: "Extérieur seulement", value: "60 % du prix" },
      { label: "Intérieur seulement", value: "50 % du prix" },
      { label: "Petits carreaux", value: "+50 %" },
      { label: "Rails et encadrements très encrassés", value: "+20 %" },
      { label: "Vitres très encrassées", value: "+25 %" },
      { label: "Sans ascenseur, dès le 3ᵉ étage", value: "+5 € par étage" },
      { label: "2 étages ou plus", value: "sur visite" },
    ]);
  });

  it("exemples calculés par le moteur de prix (minimum et remise compris)", () => {
    const p = publicPrices({ particuliers: PARTICULIERS, pros: PROS, config: config() });
    // Maison : 8 × 10 + 2 × 15 + 1 × 25 = 135 € ; tous les 3 mois : −10 % → 121,50 → 122 € (arrondi à l'euro).
    expect(p?.examples[0]).toMatchObject({ audience: "particuliers", title: "Maison de plain-pied", detail: "8 fenêtres, 2 portes-fenêtres et 1 baie vitrée", oneOffCents: 13_500, minimumApplied: false, regular: { label: "tous les 3 mois", cents: 12_200 } });
    // Appartement : 4 × 10 + 15 = 55 € → minimum de 90 € ; la remise ne passe pas sous le minimum.
    expect(p?.examples[2]).toMatchObject({ title: "Appartement", oneOffCents: 9000, minimumApplied: true, regular: null });
    // Commerce : 2 × 20 + 10 = 50 €, minimum pro de 50 €.
    expect(p?.examples[3]).toMatchObject({ audience: "pros", oneOffCents: 5000 });
  });

  it("remise dès le 2e passage, minimum du passage unique, hauteur et fin de chantier : repris tels que réglés", () => {
    const particuliers: StoredWindowGrid = {
      grid: grid({ remiseDesLe2ePassage: true, finDeChantierBp: 4000, hauteurBp: { plain_pied: 0, un_etage: 2000, plusieurs_etages: null } }),
      minimumCents: 9000,
    };
    const pros: StoredWindowGrid = { ...PROS, grid: { ...PROS.grid, minimumPonctuelCents: 8000 } };
    const p = publicPrices({ particuliers, pros, config: config() });
    expect(p?.formulas.every((f) => f.fromSecond)).toBe(true);
    // Maison à un étage : 135 € + 20 % = 162 € ; passages suivants : 162 € − 10 % = 145,80 → 146 €.
    expect(p?.examples.map((e) => e.title).slice(0, 2)).toEqual(["Maison de plain-pied", "Maison avec un étage"]);
    expect(p?.examples[0].oneOffCents).toBe(13_500);
    expect(p?.examples[1]).toMatchObject({ oneOffCents: 16_200, regular: { label: "tous les 3 mois", cents: 14_600, fromSecond: true } });
    // Commerce : 50 € de vitres, minimum de 80 € pour un passage unique, 50 € en passage régulier.
    // En formule, le 1er passage et les suivants sont au minimum de 50 € : pas de « dès le 2e passage ».
    expect(p?.examples[3]).toMatchObject({ oneOffCents: 8000, minimumApplied: true, regular: { cents: 5000, fromSecond: false } });
    expect(p?.pros).toMatchObject({ minimumCents: 5000, oneOffMinimumCents: 8000 });
    expect(p?.particuliers?.oneOffMinimumCents).toBeNull();
    expect(p?.adjustments).toContainEqual({ label: "Fin de chantier (peinture, colle)", value: "+40 %" });
    expect(p?.adjustments).toContainEqual({ label: "Travail en hauteur (vitres à l'étage)", value: "+20 %" });
    expect(pricesFaq(p!, null).find((q) => q.question.includes("régulier"))?.answer).toContain("La remise s'applique dès le 2e passage.");
  });

  it("un exemple que la grille ne chiffre pas est omis", () => {
    const sansBaie = { ...PARTICULIERS, grid: grid({ articles: { ...grid().articles, baies: null } }) };
    const p = publicPrices({ particuliers: sansBaie, pros: null, config: config() });
    expect(p?.examples.map((e) => e.title)).toEqual(["Appartement"]);
  });

  it("TVA : TTC pour les particuliers, HT pour les pros", () => {
    const p = publicPrices({ particuliers: PARTICULIERS, pros: PROS, config: config({ tvaMode: "assujetti" }) });
    expect(p?.particuliers).toMatchObject({ taxLabel: "TTC", minimumCents: 10_800 });
    expect(p?.particuliers?.rows[0].cents).toBe(1200);
    expect(p?.pros).toMatchObject({ taxLabel: "HT", minimumCents: 5000 });
    expect(p?.vatFranchise).toBe(false);
  });

  it("coopérative de services à la personne : particuliers TTC (TVA de la coopérative), professionnels en franchise", () => {
    const coop = config({ sap: { actif: true, numeroDeclaration: "SAP123456789", cooperative: { nom: "Coop Exemple", tauxTvaBp: 1000 } } });
    const particuliers: StoredWindowGrid = { grid: grid({ veranda: { prixCents: 18_000, minutes: 90 }, verandaToit: { prixCents: 21_800, minutes: 150 }, verandaToitGrande: { prixCents: 29_100, minutes: 210 }, finDeChantierBp: 4000 }), minimumCents: 9000 };
    const p = publicPrices({ particuliers, pros: PROS, config: coop });
    // Fin de chantier : jamais de crédit d'impôt, dit à côté du supplément.
    expect(p?.adjustments).toContainEqual({ label: "Fin de chantier (peinture, colle)", value: "+40 %", note: "hors crédit d'impôt, sur devis" });
    // Fenêtre : 10 € HT, 11 € TTC ; véranda : 180 € HT, 198 € TTC ; minimum : 90 € HT, 99 € TTC.
    expect(p?.particuliers).toMatchObject({ taxLabel: "TTC", vatRateBp: 1000, minimumCents: 9900 });
    expect(p?.particuliers?.verandas.map((v) => [v.kind, v.cents, v.htCents])).toEqual([
      ["parois", 19_800, 18_000],
      ["toit", 23_980, 21_800],
      ["toit_grande", 32_010, 29_100],
    ]);
    expect(p?.particuliers?.rows[0]).toMatchObject({ cents: 1100, htCents: 1000 });
    expect(p?.windowFromCents).toBe(1100);
    expect(p?.pros).toMatchObject({ taxLabel: "TVA non applicable, art. 293 B du CGI", vatRateBp: null, minimumCents: 5000 });
    expect(p?.pros?.rows[0]).toMatchObject({ cents: 1000, htCents: 1000 });
    expect(p?.vatFranchise).toBe(false);
    // Crédit d'impôt : la maison de plain-pied d'abord (cas mis en avant, celui des publicités),
    // puis la véranda et l'appartement. Maison : 135 € HT → 148,50 € TTC → 74,25 € ; véranda :
    // 180 € HT → 198 € TTC → 99 € ; appartement : minimum de 90 € HT → 99 € TTC → 49,50 €.
    expect(p?.taxCredit?.featured).toEqual({
      title: "Maison de plain-pied",
      detail: "8 fenêtres, 2 portes-fenêtres et 1 baie vitrée",
      priceCents: 14_850,
      htCents: 13_500,
      creditCents: 7425,
      afterCents: 7425,
    });
    expect(p?.taxCredit?.examples.map((e) => [e.title, e.priceCents, e.afterCents])).toEqual([
      ["Maison de plain-pied", 14_850, 7425],
      ["Véranda", 19_800, 9900],
      ["Appartement", 9900, 4950],
    ]);
    // Pages de communes : la grille TTC, le minimum et le cas mis en avant, avec la bonne préposition.
    const commune = communePriceFaq(p!, "au Mée-sur-Seine");
    expect(commune?.question).toBe("Combien coûte un laveur de vitres au Mée-sur-Seine ?");
    expect(commune?.answer).toContain("sans frais de déplacement. Par vitre, intérieur et extérieur : fenêtres 11 €, portes-fenêtres 16,50 €");
    expect(commune?.answer).toContain("TTC, avec un minimum de 99 € TTC par passage. Exemple : maison de plain-pied");
    // Page « Nettoyage de véranda » : le même cas, chiffré par le moteur.
    expect(verandaTaxCreditExample(p!.taxCredit)).toMatchObject({ priceCents: 19_800, htCents: 18_000, creditCents: 9900, afterCents: 9900 });
    expect(p?.examples[0]).toMatchObject({ title: "Maison de plain-pied", oneOffCents: 14_850, taxLabel: "TTC", afterTaxCreditCents: 7425 });
    // Commerce : jamais de crédit d'impôt, prix sans TVA.
    expect(p?.examples[3]).toMatchObject({ audience: "pros", oneOffCents: 5000, afterTaxCreditCents: null, taxLabel: "TVA non applicable, art. 293 B du CGI" });
    expect(pricesFaq(p!, null).find((q) => q.question.includes("crédit d'impôt"))?.answer).toContain(
      "Exemple : maison de plain-pied (8 fenêtres, 2 portes-fenêtres et 1 baie vitrée), 148,50 € TTC, dont 74,25 € de crédit d'impôt.",
    );
  });

  it("crédit d'impôt : aucun chiffre s'il n'est pas activé ; sans forfait véranda, la maison reste mise en avant", () => {
    const off = publicPrices({ particuliers: PARTICULIERS, pros: null, config: config() });
    expect(off?.taxCredit).toBeNull();
    expect(off?.examples[0].afterTaxCreditCents).toBeNull();
    expect(pricesFaq(off!, null).some((q) => q.question.includes("crédit d'impôt"))).toBe(false);
    // Déclaration en propre, société en franchise : pas de TVA, la moitié du prix.
    const own = config({ sap: { actif: true, numeroDeclaration: "SAP123456789" } });
    const sansVeranda: StoredWindowGrid = { grid: grid({ veranda: null }), minimumCents: 9000 };
    const p = publicPrices({ particuliers: sansVeranda, pros: null, config: own });
    expect(p?.particuliers).toMatchObject({ taxLabel: "TVA non applicable, art. 293 B du CGI", vatRateBp: null });
    expect(p?.taxCredit?.featured).toMatchObject({ title: "Maison de plain-pied", priceCents: 13_500, creditCents: 6750, afterCents: 6750 });
    expect(p?.taxCredit?.examples.map((e) => e.title)).toEqual(["Maison de plain-pied", "Appartement"]);
    expect(verandaTaxCreditExample(p!.taxCredit)).toBeNull();
    expect(verandaTaxCreditExample(null)).toBeNull();
    expect(p?.vatFranchise).toBe(true);
  });

  it("frais de déplacement : affichés seulement s'il y en a", () => {
    expect(publicPrices({ particuliers: PARTICULIERS, pros: null, config: config({ travelFees: { tranches: [{ jusquaKm: 10, montantCents: 0 }] } }) })?.travel).toEqual([]);
    const p = publicPrices({
      particuliers: PARTICULIERS,
      pros: null,
      config: config({ travelFees: { tranches: [{ jusquaKm: 10, montantCents: 0 }, { jusquaKm: 20, montantCents: 1500 }] } }),
    });
    expect(p?.travel).toEqual([
      { label: "Jusqu'à 10 km", cents: 0 },
      { label: "De 10 à 20 km", cents: 1500 },
    ]);
    // Avec des frais de déplacement, les pages de communes ne promettent pas leur absence.
    const commune = communePriceFaq(p!, "à Avon");
    expect(commune?.answer.startsWith("Les mêmes prix que dans toute notre zone. Par vitre")).toBe(true);
    expect(commune?.answer).not.toContain("déplacement");
    expect(commune?.answer).not.toContain("crédit d'impôt");
  });
});

describe("pricesFaq", () => {
  it("réponses construites avec les mêmes chiffres", () => {
    const p = publicPrices({ particuliers: PARTICULIERS, pros: null, config: config() });
    const faq = pricesFaq(p!, "Melun et Fontainebleau");
    expect(faq[0].question).toBe("Combien coûte un lavage de vitres à Melun et Fontainebleau ?");
    expect(faq[0].answer).toContain("fenêtres 10 €, portes-fenêtres 15 €, baies vitrées 25 €");
    expect(faq[0].answer).toContain("Minimum de 90 € par passage.");
    expect(faq[0].answer).toContain("Exemple : maison de plain-pied, 8 fenêtres, 2 portes-fenêtres et 1 baie vitrée, 135 €.");
    expect(faq[1].answer).toBe("Oui : −5 % 2 fois par an, −10 % tous les 3 mois, −15 % tous les mois, sans engagement de durée.");
  });
});

describe("euros", () => {
  it("sans centimes inutiles", () => {
    expect(euros(1000)).toBe("10 €");
    expect(euros(1250)).toBe("12,50 €");
    expect(euros(160_000)).toBe("1\u202f600 €");
  });
});
