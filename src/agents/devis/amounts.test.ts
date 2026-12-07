import { describe, expect, it } from "vitest";
import type { PricedQuote } from "@/lib/pricing";
import { allowedAmountsCents, amountTextToCents, citedAmountsCents, countForeignAmounts } from "./amounts";

const QUOTE: PricedQuote = {
  kind: "devis",
  lines: [
    { code: "fenetres", label: "Fenêtres (deux côtés)", quantity: 6, unitPriceCents: 1000, amountCents: 6000 },
    { code: "remise", label: "Remise passage régulier", quantity: null, unitPriceCents: null, amountCents: -600 },
    { code: "deplacement", label: "Déplacement", quantity: null, unitPriceCents: null, amountCents: 900 },
  ],
  subtotalCents: 6300,
  roundingCents: 0,
  totalHtCents: 6300,
  vatRateBp: 2000,
  vatCents: 1260,
  totalTtcCents: 7560,
  vatMention: null,
  estimatedMinutes: 40,
  agentsCount: 1,
  onSiteMinutes: 40,
  belowCost: false,
  taxCredit: { creditCents: 3780, resteAChargeCents: 3780, mention: "" },
  followingPassages: null,
  assumptions: [],
};

describe("lecture des montants", () => {
  it.each([
    ["240", 24000],
    ["240,5", 24050],
    ["240,50", 24050],
    ["12.50", 1250],
    ["1 234,56", 123456],
    ["1 234,56", 123456],
    ["1.234", 123400],
    ["1.234,5", 123450],
  ])("« %s » → %i centimes", (text, cents) => {
    expect(amountTextToCents(text)).toBe(cents);
  });

  it("trouve les montants avec leur unité, pas les autres nombres", () => {
    const text = "Pour 6 fenêtres lavées des 2 côtés : 75,60 € TTC (63 euros HT, soit 12,60 EUR de TVA). Remise de 10 %. Devis valable 30 jours. Total €75.60.";
    expect(citedAmountsCents(text)).toEqual([7560, 6300, 1260, 7560]);
  });

  it("« €240 » juste après un autre montant, et « 240 € 75 » sans double compte", () => {
    expect(citedAmountsCents("9 € et €240")).toEqual([900, 24000]);
    expect(citedAmountsCents("240 € 75 fenêtres")).toEqual([24000]);
  });

  it("montant formaté par le moteur (espace insécable fine)", () => {
    expect(citedAmountsCents("Total : 1 234,00 €")).toEqual([123400]);
    expect(citedAmountsCents("Total : 1 234,00 €")).toEqual([123400]);
  });
});

describe("contrôle des montants cités", () => {
  const allowed = allowedAmountsCents(QUOTE);

  it("montants permis : lignes, prix unitaires, totaux, TVA, crédit d'impôt (valeur absolue)", () => {
    expect([...allowed].sort((a, b) => a - b)).toEqual([600, 900, 1000, 1260, 3780, 6000, 6300, 7560]);
  });

  it("texte conforme : 0 montant étranger", () => {
    expect(countForeignAmounts("Votre devis s'élève à 75,60 € TTC, dont une remise de 6 € et 9 € de déplacement.", allowed)).toBe(0);
    expect(countForeignAmounts("Sans aucun montant.", allowed)).toBe(0);
  });

  it("montant inventé, arrondi ou modifié : rejeté", () => {
    expect(countForeignAmounts("Votre devis s'élève à 75 € TTC.", allowed)).toBe(1);
    expect(countForeignAmounts("Soit 76 euros.", allowed)).toBe(1);
    expect(countForeignAmounts("Offert : 50 € de remise et 75,60 € TTC.", allowed)).toBe(1);
  });

  it("visite nécessaire : aucun montant permis", () => {
    const none = allowedAmountsCents(null);
    expect(none.size).toBe(0);
    expect(countForeignAmounts("Nous vous proposons une visite gratuite.", none)).toBe(0);
    expect(countForeignAmounts("Comptez environ 150 € une fois sur place.", none)).toBe(1);
  });
});
