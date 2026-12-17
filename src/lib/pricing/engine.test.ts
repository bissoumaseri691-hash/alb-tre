/**
 * Moteur de prix des vitres : cas chiffrés à la main sur une grille d'EXEMPLE (prix fictifs,
 * choisis pour se vérifier de tête ; ce ne sont pas les tarifs de la société). Un écart d'un
 * centime fait échouer la suite (SPEC). Les 30 cas chiffrés par le dirigeant sur SA grille
 * viendront s'ajouter dans `engine-owner-cases.test.ts`.
 */
import { describe, expect, it } from "vitest";
import type { WindowDetails } from "@/lib/domain";
import {
  VAT_FRANCHISE_MENTION,
  activeSapCooperative,
  householdVatRateBp,
  priceWindows,
  travelFeeCents,
  type PricedQuote,
  type PricingConfig,
  type PricingResult,
  type WindowPricingInput,
} from "./engine";
import { applyBp, formatEuros, parseEurosToCents, parsePercentToBp, roundToEuro } from "./money";
import type { StoredWindowGrid, WindowGrid } from "./window-grid";

const GRID: WindowGrid = {
  articles: {
    fenetres: { prixCents: 1000, minutes: 6 },
    portesFenetres: { prixCents: 1500, minutes: 8 },
    baies: { prixCents: 2500, minutes: 12 },
    fenetresToit: { prixCents: 2000, minutes: 10 },
    vitrines: { prixCents: 3000, minutes: 15 },
    portesVitrees: { prixCents: 1500, minutes: 8 },
    entrees: { prixCents: 2000, minutes: 10 },
  },
  cotesBp: { les_deux: 10000, exterieur: 6000, interieur: 5000 },
  salissureBp: { leger: 9000, standard: 10000, tres_sale: 15000 },
  petitsCarreauxBp: 5000,
  encadrementsBp: 2000,
  veranda: { prixCents: 4000, minutes: 45 },
  hauteurBp: { plain_pied: 0, un_etage: 1000, plusieurs_etages: 2500 },
  etageSansAscenseur: { aPartirDe: 3, parEtageCents: 300 },
  frequenceRemiseBp: { une_fois: 0, mensuel: 2000, trimestriel: 1500, semestriel: 1000 },
  visiteAuDelaDeVitres: null,
};
const STORED: StoredWindowGrid = { grid: GRID, minimumCents: 6000 };

const CONFIG: PricingConfig = {
  tvaMode: "franchise",
  tauxTvaParticulierBp: 2000,
  tauxTvaProBp: 2000,
  plancherHoraireCents: 2600,
  seuilDeuxAgentsMinutes: 240,
  sap: { actif: false, numeroDeclaration: "" },
  travelFees: {
    tranches: [
      { jusquaKm: 10, montantCents: 0 },
      { jusquaKm: 20, montantCents: 800 },
      { jusquaKm: 30, montantCents: 1500 },
    ],
  },
};

function house(quantites: WindowDetails["quantites"], extra: Partial<WindowDetails> = {}): WindowDetails {
  return { lieu: "maison", quantites, cotes: "les_deux", hauteur: "plain_pied", dernierNettoyage: "moins_6_mois", options: [], ...extra };
}

function input(details: WindowDetails, extra: Partial<WindowPricingInput> = {}): WindowPricingInput {
  return { service: "vitres", clientType: "particulier", details, soilingLevel: "standard", floor: null, hasElevator: null, distanceKm: 5, ...extra };
}

function quote(i: WindowPricingInput, stored: StoredWindowGrid | null = STORED, config: PricingConfig = CONFIG): PricedQuote {
  const r = priceWindows(i, stored, config);
  if (r.kind !== "devis") throw new Error(`Devis attendu, visite : ${JSON.stringify(r.reasons)}`);
  // Invariant : la somme des lignes est le total HT.
  expect(r.lines.reduce((s, l) => s + l.amountCents, 0)).toBe(r.totalHtCents);
  return r;
}

function amounts(q: PricedQuote): Record<string, number> {
  return Object.fromEntries(q.lines.map((l) => [l.code, l.amountCents]));
}

function visit(r: PricingResult): string[] {
  if (r.kind !== "visite") throw new Error("Visite attendue");
  return r.reasons.map((x) => x.code);
}

describe("argent", () => {
  it("arrondis au centime et à l'euro, demi vers le haut", () => {
    expect(applyBp(1005, 5000)).toBe(503);
    expect(applyBp(1000, 6000)).toBe(600);
    expect(applyBp(-1005, 5000)).toBe(-503);
    expect(roundToEuro(8050)).toBe(8100);
    expect(roundToEuro(7910)).toBe(7900);
    expect(roundToEuro(12155)).toBe(12200);
    expect(() => applyBp(10.5, 100)).toThrow();
  });

  it("lecture et affichage", () => {
    expect(formatEuros(123456)).toBe("1 234,56 €".replace(" ", " "));
    expect(formatEuros(-50)).toBe("-0,50 €");
    expect(parseEurosToCents("12,5")).toBe(1250);
    expect(parseEurosToCents("12")).toBe(1200);
    expect(parseEurosToCents("0,05 €")).toBe(5);
    expect(parseEurosToCents("12,345")).toBeNull();
    expect(parseEurosToCents("-3")).toBeNull();
    expect(parsePercentToBp("12,5 %")).toBe(1250);
    expect(parsePercentToBp("100")).toBe(10000);
    expect(parsePercentToBp("abc")).toBeNull();
  });
});

describe("vitres d'une maison", () => {
  it("1. 8 fenêtres et 2 baies, les deux côtés, plain-pied, à 5 km", () => {
    const q = quote(input(house({ fenetres: 8, baies: 2 })));
    expect(q.lines).toEqual([
      { code: "vitres:fenetres", label: "Fenêtres (intérieur et extérieur)", quantity: 8, unitPriceCents: 1000, amountCents: 8000 },
      { code: "vitres:baies", label: "Baies vitrées (intérieur et extérieur)", quantity: 2, unitPriceCents: 2500, amountCents: 5000 },
    ]);
    expect(q).toMatchObject({ totalHtCents: 13000, vatRateBp: null, vatCents: 0, totalTtcCents: 13000, vatMention: VAT_FRANCHISE_MENTION });
    expect(q).toMatchObject({ estimatedMinutes: 75, agentsCount: 1, onSiteMinutes: 75, belowCost: false, roundingCents: 0, taxCredit: null });
  });

  it("2. extérieur seulement : 60 % du prix par vitre", () => {
    const q = quote(input(house({ fenetres: 8, baies: 2 }, { cotes: "exterieur" })));
    expect(q.lines.map((l) => [l.unitPriceCents, l.amountCents])).toEqual([[600, 4800], [1500, 3000]]);
    expect(q.totalHtCents).toBe(7800);
    expect(q.estimatedMinutes).toBe(45); // 72 × 0,6 = 43,2
  });

  it("3. intérieur seulement, 3 fenêtres : minimum de facturation", () => {
    const q = quote(input(house({ fenetres: 3 }, { cotes: "interieur" })));
    expect(amounts(q)).toEqual({ "vitres:fenetres": 1500, minimum: 4500 });
    expect(q.totalHtCents).toBe(6000);
    expect(q.estimatedMinutes).toBe(10); // 9 minutes
  });

  it("4. très sale : +50 % sur les vitres, temps × 1,5", () => {
    const q = quote(input(house({ fenetres: 8 }), { soilingLevel: "tres_sale" }));
    expect(amounts(q)).toEqual({ "vitres:fenetres": 8000, salissure: 4000 });
    expect(q.totalHtCents).toBe(12000);
    expect(q.estimatedMinutes).toBe(75); // 48 × 1,5 = 72
  });

  it("5. entretenues récemment : -10 %", () => {
    const q = quote(input(house({ fenetres: 8 }), { soilingLevel: "leger" }));
    expect(amounts(q)).toEqual({ "vitres:fenetres": 8000, salissure: -800 });
    expect(q.totalHtCents).toBe(7200);
  });

  it("6. petits carreaux : +50 % sur les vitres", () => {
    const q = quote(input(house({ fenetres: 8 }, { options: ["petitsCarreaux"] })));
    expect(amounts(q)).toEqual({ "vitres:fenetres": 8000, petits_carreaux: 4000 });
    expect(q.estimatedMinutes).toBe(75);
  });

  it("7. petits carreaux et cadres : +50 % et +20 %, calculés sur les vitres", () => {
    const q = quote(input(house({ fenetres: 10 }, { options: ["petitsCarreaux", "encadrements"] })));
    expect(amounts(q)).toEqual({ "vitres:fenetres": 10000, petits_carreaux: 5000, encadrements: 2000 });
    expect(q.totalHtCents).toBe(17000);
    expect(q.estimatedMinutes).toBe(105); // 60 × 1,7 = 102
  });

  it("8 bis. toit de véranda : son propre forfait, jamais compris en silence", () => {
    const stored: StoredWindowGrid = { grid: { ...GRID, verandaToit: { prixCents: 7000, minutes: 90 }, verandaToitGrande: { prixCents: 9500, minutes: 150 } }, minimumCents: 6000 };
    const price = (veranda?: "parois" | "toit" | "toit_grande") => quote(input(house({ fenetres: 4 }, { options: ["veranda"], veranda })), stored);
    expect(amounts(price("parois"))).toEqual({ "vitres:fenetres": 4000, veranda: 4000 });
    expect(amounts(price("toit"))).toEqual({ "vitres:fenetres": 4000, veranda: 7000 });
    expect(amounts(price("toit_grande"))).toEqual({ "vitres:fenetres": 4000, veranda: 9500 });
    expect(price("toit").assumptions.join(" ")).toContain("demander 2 photos avant de valider");
    // Toit non précisé : parois seules, et l'équipe est prévenue.
    expect(amounts(price())).toEqual({ "vitres:fenetres": 4000, veranda: 4000 });
    expect(price().assumptions.join(" ")).toContain("toit et taille non précisés");
    // Toit demandé sans forfait réglé : aucun prix donné.
    const visit = priceWindows(input(house({ fenetres: 4 }, { options: ["veranda"], veranda: "toit" })), STORED, CONFIG);
    expect(visit).toMatchObject({ kind: "visite", reasons: [{ code: "veranda_sur_visite", detail: "Véranda avec toit : chiffrée sur photos ou visite." }] });
    // Sans la case « véranda », la précision est ignorée.
    expect(amounts(quote(input(house({ fenetres: 8 }, { veranda: "toit" })), stored))).toEqual({ "vitres:fenetres": 8000 });
  });

  it("8. véranda : forfait et temps ajoutés", () => {
    const q = quote(input(house({ fenetres: 4 }, { options: ["veranda"] })));
    expect(amounts(q)).toEqual({ "vitres:fenetres": 4000, veranda: 4000 });
    expect(q.estimatedMinutes).toBe(70); // 24 + 45
  });

  it("9. un étage : +10 % sur les prestations", () => {
    const q = quote(input(house({ fenetres: 8, baies: 2 }, { hauteur: "un_etage" })));
    expect(amounts(q)).toMatchObject({ hauteur: 1300 });
    expect(q.totalHtCents).toBe(14300);
    expect(q.estimatedMinutes).toBe(80); // 72 × 1,1 = 79,2
  });

  it("10. deux étages ou plus : +25 %", () => {
    const q = quote(input(house({ fenetres: 6, fenetresToit: 1 }, { hauteur: "plusieurs_etages" })));
    expect(amounts(q)).toEqual({ "vitres:fenetres": 6000, "vitres:fenetresToit": 2000, hauteur: 2000 });
    expect(q.estimatedMinutes).toBe(60); // 46 × 1,25 = 57,5
  });

  it("11. arrondi à l'euro, vers le haut ou vers le bas", () => {
    const up = quote(input(house({ fenetres: 7 })), { grid: { ...GRID, articles: { ...GRID.articles, fenetres: { prixCents: 1150, minutes: 6 } } }, minimumCents: 6000 });
    expect(amounts(up)).toEqual({ "vitres:fenetres": 8050, arrondi: 50 });
    expect(up).toMatchObject({ subtotalCents: 8050, roundingCents: 50, totalHtCents: 8100 });
    const down = quote(input(house({ fenetres: 7 })), { grid: { ...GRID, articles: { ...GRID.articles, fenetres: { prixCents: 1130, minutes: 6 } } }, minimumCents: 6000 });
    expect(down).toMatchObject({ roundingCents: -10, totalHtCents: 7900 });
  });

  it("12. passage tous les mois : -20 %", () => {
    const q = quote(input(house({ fenetres: 8, baies: 2 }, { frequence: "mensuel" })));
    expect(amounts(q)).toMatchObject({ frequence: -2600 });
    expect(q.totalHtCents).toBe(10400);
  });

  it("13. tous les 3 mois avec un étage : remise sur prestations et hauteur, puis arrondi", () => {
    const q = quote(input(house({ fenetres: 8, baies: 2 }, { hauteur: "un_etage", frequence: "trimestriel" })));
    expect(amounts(q)).toMatchObject({ hauteur: 1300, frequence: -2145, arrondi: 45 });
    expect(q.totalHtCents).toBe(12200); // 12 155 → 122 €
  });

  it("14. 2 fois par an : -10 %", () => {
    const q = quote(input(house({ portesFenetres: 4 }, { frequence: "semestriel" })));
    expect(amounts(q)).toEqual({ "vitres:portesFenetres": 6000, frequence: -600, minimum: 600 });
    expect(q.totalHtCents).toBe(6000);
  });
});

describe("déplacement et minimum", () => {
  it("15. à 15 km : tranche de 8 €", () => {
    expect(quote(input(house({ fenetres: 8, baies: 2 }), { distanceKm: 15 })).totalHtCents).toBe(13800);
  });

  it("16. à 25 km : 15 € ; 17. au-delà de la dernière tranche : la dernière s'applique", () => {
    expect(quote(input(house({ fenetres: 8, baies: 2 }), { distanceKm: 25 })).totalHtCents).toBe(14500);
    expect(quote(input(house({ fenetres: 8, baies: 2 }), { distanceKm: 40 })).totalHtCents).toBe(14500);
    expect(travelFeeCents(10, CONFIG.travelFees.tranches)).toBe(0);
    expect(travelFeeCents(10.01, CONFIG.travelFees.tranches)).toBe(800);
    expect(travelFeeCents(12, [])).toBe(0);
  });

  it("18. distance inconnue : pas de déplacement, hypothèse signalée", () => {
    const q = quote(input(house({ fenetres: 8, baies: 2 }), { distanceKm: null }));
    expect(q.totalHtCents).toBe(13000);
    expect(q.assumptions).toContain("Distance inconnue : déplacement non compté.");
  });

  it("19. petit chantier avec déplacement : complément jusqu'au minimum", () => {
    const q = quote(input(house({ fenetres: 2 }), { distanceKm: 15 }));
    expect(amounts(q)).toEqual({ "vitres:fenetres": 2000, deplacement: 800, minimum: 3200 });
    expect(q.totalHtCents).toBe(6000);
  });
});

describe("appartements", () => {
  const flat = (quantites: WindowDetails["quantites"]) => ({ ...house(quantites), lieu: "appartement" as const, hauteur: undefined });

  it("20. 5e étage sans ascenseur : 3 € par étage à partir du 3e", () => {
    const q = quote(input(flat({ fenetres: 4, portesFenetres: 1 }), { floor: 5, hasElevator: false }));
    expect(amounts(q)).toEqual({ "vitres:fenetres": 4000, "vitres:portesFenetres": 1500, etages: 900 });
    expect(q.lines.find((l) => l.code === "etages")).toMatchObject({ quantity: 3, unitPriceCents: 300 });
  });

  it("21. avec ascenseur, ou 22. sous le 3e étage : pas de supplément ; la hauteur ne compte pas", () => {
    expect(amounts(quote(input(flat({ fenetres: 4, portesFenetres: 1 }), { floor: 5, hasElevator: true })))).not.toHaveProperty("etages");
    const low = quote(input({ ...flat({ fenetres: 7 }), hauteur: "plusieurs_etages" }, { floor: 2, hasElevator: false }));
    expect(amounts(low)).toEqual({ "vitres:fenetres": 7000 });
    expect(low.assumptions.some((a) => a.includes("Hauteur"))).toBe(false);
  });
});

describe("professionnels et copropriétés", () => {
  const shop = (quantites: WindowDetails["quantites"]): WindowDetails => ({ lieu: "commerce", quantites, cotes: "les_deux", hauteur: "plain_pied", options: [] });

  it("23. commerce : vitrines et portes vitrées", () => {
    const q = quote(input(shop({ vitrines: 4, portesVitrees: 2 }), { service: "vitres_professionnels", clientType: "pro" }));
    expect(q.totalHtCents).toBe(15000);
    expect(q.estimatedMinutes).toBe(80); // 60 + 16 = 76
  });

  it("24. TVA : 20 % pour un pro, 10 % pour un particulier si réglé ainsi", () => {
    const vat: PricingConfig = { ...CONFIG, tvaMode: "assujetti", tauxTvaParticulierBp: 1000, tauxTvaProBp: 2000 };
    const pro = quote(input(shop({ vitrines: 4, portesVitrees: 2 }), { service: "vitres_professionnels", clientType: "pro" }), STORED, vat);
    expect(pro).toMatchObject({ totalHtCents: 15000, vatRateBp: 2000, vatCents: 3000, totalTtcCents: 18000, vatMention: null });
    const home = quote(input(house({ fenetres: 8, baies: 2 })), STORED, vat);
    expect(home).toMatchObject({ vatRateBp: 1000, vatCents: 1300, totalTtcCents: 14300 });
  });

  it("25. au-delà du seuil de vitres : visite nécessaire", () => {
    const pros: StoredWindowGrid = { grid: { ...GRID, visiteAuDelaDeVitres: 40 }, minimumCents: 6000 };
    expect(visit(priceWindows(input(shop({ vitrines: 30, portesVitrees: 15 }), { service: "vitres_professionnels", clientType: "pro" }), pros, CONFIG))).toEqual(["trop_de_vitres"]);
    // 40 tout juste : devis.
    expect(priceWindows(input(shop({ vitrines: 25, portesVitrees: 15 }), { service: "vitres_professionnels", clientType: "pro" }), pros, CONFIG).kind).toBe("devis");
  });

  it("26. copropriété : les entrées sont chiffrées mais ne comptent pas comme des vitres", () => {
    const copro: WindowDetails = { lieu: "copropriete", quantites: { entrees: 3, portesVitrees: 6, fenetres: 12 }, cotes: "les_deux", hauteur: "plain_pied", options: [] };
    const q = quote(input(copro, { service: "vitres_copropriete", clientType: "pro" }), { grid: { ...GRID, visiteAuDelaDeVitres: 18 }, minimumCents: 6000 });
    expect(q.totalHtCents).toBe(27000);
    expect(q.estimatedMinutes).toBe(150);
  });
});

describe("temps, équipe et plancher", () => {
  it("27. plus de 4 heures de travail : deux personnes", () => {
    const q = quote(input(house({ fenetres: 30, baies: 10 })));
    expect(q).toMatchObject({ totalHtCents: 55000, estimatedMinutes: 300, agentsCount: 2, onSiteMinutes: 150 });
  });

  it("28. prix trop bas pour le temps : alerte « sous le coût »", () => {
    const cheap: StoredWindowGrid = { grid: { ...GRID, articles: { ...GRID.articles, fenetres: { prixCents: 500, minutes: 20 } } }, minimumCents: 6000 };
    const q = quote(input(house({ fenetres: 10 })), cheap);
    expect(q.totalHtCents).toBe(6000);
    expect(q.estimatedMinutes).toBe(200);
    expect(q.belowCost).toBe(true); // 60 € pour 3 h 20 < 26 €/h
    expect(quote(input(house({ fenetres: 8, baies: 2 }))).belowCost).toBe(false);
  });
});

describe("crédit d'impôt services à la personne", () => {
  const sap: PricingConfig = { ...CONFIG, sap: { actif: true, numeroDeclaration: "SAP123456789" } };

  it("29. particulier à domicile : 50 % du TTC, mention avec le numéro de déclaration", () => {
    const q = quote(input(house({ fenetres: 8, baies: 2 })), STORED, sap);
    expect(q.taxCredit).toMatchObject({ creditCents: 6500, resteAChargeCents: 6500 });
    expect(q.taxCredit?.mention).toContain("SAP123456789");
  });

  it("30. jamais pour un pro, un commerce, ou sans numéro de déclaration", () => {
    expect(quote(input(house({ fenetres: 8 }), { clientType: "pro" }), STORED, sap).taxCredit).toBeNull();
    const shopDetails: WindowDetails = { lieu: "commerce", quantites: { vitrines: 4 }, cotes: "les_deux", hauteur: "plain_pied", options: [] };
    expect(quote(input(shopDetails, { service: "vitres_professionnels" }), STORED, sap).taxCredit).toBeNull();
    expect(quote(input(house({ fenetres: 8 })), STORED, { ...sap, sap: { actif: true, numeroDeclaration: " " } }).taxCredit).toBeNull();
  });

  it("30 bis. jamais pour un lavage de fin de chantier (remise en état, pas entretien courant)", () => {
    const q = quote(input(house({ fenetres: 8, baies: 2 }, { options: ["finDeChantier"] })), STORED, sap);
    expect(q.taxCredit).toBeNull();
  });
});

describe("coopérative de services à la personne (elle facture les particuliers, avec sa TVA)", () => {
  // Société en franchise de TVA, membre d'une coopérative qui facture à 10 %.
  const coop: PricingConfig = { ...CONFIG, sap: { actif: true, numeroDeclaration: "SAP123456789", cooperative: { nom: "Coop Exemple", tauxTvaBp: 1000 } } };
  const shopDetails: WindowDetails = { lieu: "commerce", quantites: { vitrines: 4 }, cotes: "les_deux", hauteur: "plain_pied", options: [] };

  it("C1. particulier à domicile : TVA de la coopérative, crédit d'impôt sur le TTC", () => {
    const q = quote(input(house({ fenetres: 8, baies: 2 })), STORED, coop);
    // 8 × 10 € + 2 × 25 € = 130 € HT ; TVA 10 % = 13 € ; 143 € TTC ; la moitié revient au client.
    expect(q).toMatchObject({ totalHtCents: 13000, vatRateBp: 1000, vatCents: 1300, totalTtcCents: 14300, vatMention: null });
    expect(q.taxCredit).toMatchObject({ creditCents: 7150, resteAChargeCents: 7150 });
    expect(q.taxCredit?.mention).toContain("facturée par la coopérative Coop Exemple");
    expect(q.taxCredit?.mention).toContain("SAP123456789");
  });

  it("C2. véranda au forfait : le prix TTC et le reste à charge", () => {
    const stored: StoredWindowGrid = { grid: { ...GRID, veranda: { prixCents: 18000, minutes: 90 } }, minimumCents: 6000 };
    const q = quote(input(house({}, { options: ["veranda"] })), stored, coop);
    expect(q).toMatchObject({ totalHtCents: 18000, vatCents: 1800, totalTtcCents: 19800 });
    expect(q.taxCredit).toMatchObject({ creditCents: 9900, resteAChargeCents: 9900 });
  });

  it("C3. professionnel ou commerce : facturé par la société, en franchise, sans crédit d'impôt", () => {
    for (const q of [quote(input(house({ fenetres: 8 }), { clientType: "pro" }), STORED, coop), quote(input(shopDetails, { service: "vitres_professionnels" }), STORED, coop)]) {
      expect(q).toMatchObject({ vatRateBp: null, vatCents: 0, vatMention: VAT_FRANCHISE_MENTION, taxCredit: null });
      expect(q.totalTtcCents).toBe(q.totalHtCents);
    }
  });

  it("C4. fin de chantier chez un particulier : facturée par la société, sans TVA ni crédit d'impôt", () => {
    const q = quote(input(house({ fenetres: 8, baies: 2 }, { options: ["finDeChantier"] })), STORED, coop);
    expect(q).toMatchObject({ vatRateBp: null, vatMention: VAT_FRANCHISE_MENTION, taxCredit: null });
  });

  it("C5. formule régulière : le prix des passages suivants est TTC lui aussi", () => {
    const q = quote(input(house({ fenetres: 8, baies: 2 }, { frequence: "trimestriel" }), { welcomeOffer: { remiseBp: 2000, libelle: "Offre de bienvenue" } }), STORED, coop);
    const next = q.followingPassages;
    expect(next).not.toBeNull();
    expect(next?.totalTtcCents).toBe((next?.totalHtCents ?? 0) + applyBp(next?.totalHtCents ?? 0, 1000));
    expect(next?.mention).toContain("TTC par passage");
  });

  it("C6. sans nom de coopérative, sans numéro ou crédit d'impôt coupé : la société facture comme avant", () => {
    const noName: PricingConfig = { ...coop, sap: { ...coop.sap, cooperative: { nom: " ", tauxTvaBp: 1000 } } };
    const off: PricingConfig = { ...coop, sap: { ...coop.sap, actif: false } };
    const noNumber: PricingConfig = { ...coop, sap: { ...coop.sap, numeroDeclaration: "" } };
    expect(quote(input(house({ fenetres: 8, baies: 2 })), STORED, noName)).toMatchObject({ vatRateBp: null, vatMention: VAT_FRANCHISE_MENTION });
    expect(quote(input(house({ fenetres: 8, baies: 2 })), STORED, noName).taxCredit?.mention).toContain("Déclaration n° SAP123456789");
    for (const config of [off, noNumber]) {
      expect(activeSapCooperative(config)).toBeNull();
      expect(quote(input(house({ fenetres: 8, baies: 2 })), STORED, config)).toMatchObject({ vatRateBp: null, taxCredit: null });
    }
  });

  it("C7. TVA d'un particulier pour l'affichage des prix publics", () => {
    expect(householdVatRateBp(coop)).toBe(1000);
    expect(householdVatRateBp(CONFIG)).toBeNull();
    expect(householdVatRateBp({ ...CONFIG, tvaMode: "assujetti" })).toBe(2000);
    // La coopérative l'emporte sur le régime de la société.
    expect(householdVatRateBp({ ...coop, tvaMode: "assujetti" })).toBe(1000);
  });
});

describe("visite nécessaire et hypothèses", () => {
  it("31. aucune grille, type non chiffré, quantité inconnue, hauteur ou véranda sur visite", () => {
    expect(visit(priceWindows(input(house({ fenetres: 8 })), null, CONFIG))).toEqual(["grille_absente"]);
    const partial: StoredWindowGrid = {
      grid: { ...GRID, articles: { ...GRID.articles, fenetresToit: null }, veranda: null, hauteurBp: { ...GRID.hauteurBp, plusieurs_etages: null } },
      minimumCents: 6000,
    };
    expect(visit(priceWindows(input(house({ fenetresToit: 2, fenetres: 3 })), partial, CONFIG))).toEqual(["prix_manquant"]);
    expect(visit(priceWindows(input(house({})), STORED, CONFIG))).toEqual(["quantite_inconnue"]);
    expect(visit(priceWindows(input(house({ fenetres: 3 }, { hauteur: "plusieurs_etages" })), partial, CONFIG))).toEqual(["hauteur_sur_visite"]);
    expect(visit(priceWindows(input(house({ fenetres: 3 }, { options: ["veranda"] })), partial, CONFIG))).toEqual(["veranda_sur_visite"]);
  });

  it("32. informations manquantes : valeurs prudentes, signalées à la personne qui valide", () => {
    const d: WindowDetails = { lieu: "maison", quantites: { fenetres: 8, baies: 2 }, options: [] };
    const q = quote(input(d, { soilingLevel: null }));
    expect(q.totalHtCents).toBe(13000);
    expect(q.assumptions).toEqual([
      "Côtés non précisés : intérieur et extérieur comptés.",
      "État des vitres non précisé : salissure standard comptée.",
      "Hauteur non précisée : plain-pied compté.",
    ]);
  });
});

describe("offre de bienvenue (1re intervention)", () => {
  // Maison : 8 fenêtres (80 €) + 2 baies (50 €) = 130 € de prestations, plain-pied, 5 km.
  const HOME = house({ fenetres: 8, baies: 2 });
  const WELCOME = { remiseBp: 2000, libelle: "Offre de bienvenue, 1re intervention" };

  it("33. passage unique : -20 % sur les prestations, une ligne dédiée, pas de passages suivants", () => {
    const q = quote(input(HOME, { welcomeOffer: WELCOME }));
    expect(amounts(q)).toMatchObject({ bienvenue: -2600 });
    expect(q.lines.find((l) => l.code === "bienvenue")?.label).toBe("Offre de bienvenue, 1re intervention (-20 %)");
    expect(q.totalHtCents).toBe(10400);
    expect(q.followingPassages).toBeNull();
    // Sans offre : prix normal, aucune ligne.
    const plain = quote(input(HOME));
    expect(plain.totalHtCents).toBe(13000);
    expect(plain.lines.some((l) => l.code === "bienvenue")).toBe(false);
    expect(quote(input(HOME, { welcomeOffer: null })).totalHtCents).toBe(13000);
  });

  it("34. abonnement : l'offre remplace la remise de fréquence (non cumulable), passages suivants indiqués", () => {
    const q = quote(input(house({ fenetres: 8, baies: 2 }, { frequence: "trimestriel" }), { welcomeOffer: WELCOME }));
    expect(amounts(q).bienvenue).toBe(-2600);
    expect(q.lines.some((l) => l.code === "frequence")).toBe(false);
    expect(q.totalHtCents).toBe(10400);
    // Passages suivants : 130 € - 15 % = 110,50 € → 111 € à l'euro.
    expect(q.followingPassages).toEqual({
      totalHtCents: 11100,
      totalTtcCents: 11100,
      mention: "Offre valable pour la 1re intervention. Passages suivants (tous les 3 mois) : 111,00 € par passage.",
    });
  });

  it("35. remise de fréquence plus forte que l'offre : la fréquence s'applique, l'écart est signalé", () => {
    const q = quote(input(house({ fenetres: 8, baies: 2 }, { frequence: "mensuel" }), { welcomeOffer: { ...WELCOME, remiseBp: 1000 } }));
    expect(amounts(q)).toMatchObject({ frequence: -2600 });
    expect(q.lines.some((l) => l.code === "bienvenue")).toBe(false);
    expect(q.followingPassages).toBeNull();
    expect(q.assumptions).toContain("Offre de bienvenue (-10 %) non appliquée : la remise de passage régulier (-20 %) est plus forte.");
    // À égalité, l'offre s'applique (c'est celle de la publicité).
    expect(amounts(quote(input(house({ fenetres: 8, baies: 2 }, { frequence: "mensuel" }), { welcomeOffer: WELCOME }))).bienvenue).toBe(-2600);
  });

  it("36. le minimum de facturation reste dû après l'offre ; la hauteur est remisée avec le reste", () => {
    const small = quote(input(house({ fenetres: 3 }), { welcomeOffer: WELCOME }));
    expect(amounts(small)).toMatchObject({ bienvenue: -600, minimum: 3600 });
    expect(small.totalHtCents).toBe(6000);
    // 1 étage (+10 %) : 130 + 13 = 143 € ; -20 % = -28,60 € ; 114,40 € → 114 €.
    const upstairs = quote(input(house({ fenetres: 8, baies: 2 }, { hauteur: "un_etage" }), { welcomeOffer: WELCOME }));
    expect(amounts(upstairs)).toMatchObject({ hauteur: 1300, bienvenue: -2860 });
    expect(upstairs.totalHtCents).toBe(11400);
  });

  it("37. TVA facturée : le prix des passages suivants est donné TTC", () => {
    const config: PricingConfig = { ...CONFIG, tvaMode: "assujetti", tauxTvaParticulierBp: 1000 };
    const q = quote(input(house({ fenetres: 8, baies: 2 }, { frequence: "trimestriel" }), { welcomeOffer: WELCOME }), STORED, config);
    expect(q.totalTtcCents).toBe(11440);
    expect(q.followingPassages).toEqual({
      totalHtCents: 11100,
      totalTtcCents: 12210,
      mention: "Offre valable pour la 1re intervention. Passages suivants (tous les 3 mois) : 122,10 € TTC par passage.",
    });
  });
});

describe("remise dès le 2e passage, minimum du passage unique, fin de chantier (8 décembre 2026)", () => {
  // Maison : 8 fenêtres (80 €) + 2 baies (50 €) = 130 € de prestations, plain-pied, 5 km.
  const HOME = house({ fenetres: 8, baies: 2 });
  const QUARTERLY = house({ fenetres: 8, baies: 2 }, { frequence: "trimestriel" });
  const FROM_SECOND: StoredWindowGrid = { grid: { ...GRID, remiseDesLe2ePassage: true }, minimumCents: 6000 };

  it("38. formule régulière : 1er passage sans la remise, passages suivants avec", () => {
    const q = quote(input(QUARTERLY), FROM_SECOND);
    expect(q.lines.some((l) => l.code === "frequence")).toBe(false);
    expect(q.totalHtCents).toBe(13000);
    // Passages suivants : 130 € - 15 % = 110,50 € → 111 € à l'euro.
    expect(q.followingPassages).toEqual({
      totalHtCents: 11100,
      totalTtcCents: 11100,
      mention: "1er passage sans la remise de passage régulier. Passages suivants (tous les 3 mois) : 111,00 € par passage, remise de passage régulier (-15 %) comprise.",
    });
    // Passage unique : rien ne change. Grille sans le réglage : remise dès le 1er passage.
    expect(quote(input(HOME), FROM_SECOND)).toMatchObject({ totalHtCents: 13000, followingPassages: null });
    expect(quote(input(QUARTERLY))).toMatchObject({ totalHtCents: 11100, followingPassages: null });
  });

  it("39. avec l'offre de bienvenue : elle s'applique au 1er passage, même plus faible que la remise de fréquence", () => {
    const q = quote(input(QUARTERLY, { welcomeOffer: { remiseBp: 1000, libelle: "Offre de bienvenue" } }), FROM_SECOND);
    expect(amounts(q)).toMatchObject({ bienvenue: -1300 });
    expect(q.lines.some((l) => l.code === "frequence")).toBe(false);
    expect(q.totalHtCents).toBe(11700);
    expect(q.assumptions.some((a) => a.includes("non appliquée"))).toBe(false);
    expect(q.followingPassages).toEqual({
      totalHtCents: 11100,
      totalTtcCents: 11100,
      mention: "Offre valable pour la 1re intervention. Passages suivants (tous les 3 mois) : 111,00 € par passage, remise de passage régulier (-15 %) comprise.",
    });
  });

  it("40. passage « suivant » : remise de fréquence, jamais d'offre de bienvenue ni de passages suivants", () => {
    const q = quote(input(QUARTERLY, { passage: "suivant", welcomeOffer: { remiseBp: 2000, libelle: "Offre de bienvenue" } }), FROM_SECOND);
    expect(amounts(q)).toMatchObject({ frequence: -1950 });
    expect(q.lines.some((l) => l.code === "bienvenue")).toBe(false);
    expect(q.totalHtCents).toBe(11100);
    expect(q.followingPassages).toBeNull();
  });

  it("41. minimum du passage unique : plus élevé que celui des passages réguliers", () => {
    const stored: StoredWindowGrid = { grid: { ...GRID, minimumPonctuelCents: 8000 }, minimumCents: 6000 };
    // 3 fenêtres = 30 € : complément jusqu'à 80 € pour un passage unique.
    const once = quote(input(house({ fenetres: 3 })), stored);
    expect(amounts(once)).toMatchObject({ minimum: 5000 });
    expect(once.totalHtCents).toBe(8000);
    // Tous les 3 mois : 30 € - 15 % = 25,50 € ; complément jusqu'au minimum général de 60 €.
    const regular = quote(input(house({ fenetres: 3 }, { frequence: "trimestriel" })), stored);
    expect(amounts(regular)).toMatchObject({ frequence: -450, minimum: 3450 });
    expect(regular.totalHtCents).toBe(6000);
    // Non réglé (absent ou null) : le minimum général.
    expect(quote(input(house({ fenetres: 3 })), { grid: { ...GRID, minimumPonctuelCents: null }, minimumCents: 6000 }).totalHtCents).toBe(6000);
    expect(quote(input(house({ fenetres: 3 }))).totalHtCents).toBe(6000);
  });

  it("42. fin de chantier : +40 % sur les vitres, à la place du coefficient de salissure", () => {
    const stored: StoredWindowGrid = { grid: { ...GRID, finDeChantierBp: 4000 }, minimumCents: 6000 };
    const works = house({ fenetres: 8, baies: 2 }, { options: ["finDeChantier"] });
    const q = quote(input(works, { soilingLevel: "tres_sale" }), stored);
    expect(amounts(q)).toMatchObject({ fin_de_chantier: 5200 });
    expect(q.lines.find((l) => l.code === "fin_de_chantier")?.label).toBe("Fin de chantier : peinture, colle, ciment (+40 %)");
    expect(q.lines.some((l) => l.code === "salissure")).toBe(false);
    expect(q.totalHtCents).toBe(18200);
    // Temps : 8 × 6 + 2 × 12 = 72 min, +40 % = 100,8 → 105 min.
    expect(q.estimatedMinutes).toBe(105);
    // Sans la case cochée : le coefficient « très sale » (+50 %) s'applique comme avant.
    expect(quote(input(HOME, { soilingLevel: "tres_sale" }), stored).totalHtCents).toBe(19500);
    // Case cochée mais majoration non réglée : salissure habituelle, et la personne qui valide est prévenue.
    const unset = quote(input(works, { soilingLevel: "tres_sale" }));
    expect(unset.totalHtCents).toBe(19500);
    expect(unset.assumptions).toContain("Fin de chantier signalée : aucune majoration réglée dans la grille, prix à vérifier.");
  });
});
