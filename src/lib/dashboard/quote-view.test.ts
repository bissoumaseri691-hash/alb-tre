import { describe, expect, it } from "vitest";
import type { Quote } from "@/db/schema";
import { toQuoteView } from "./quote-view";

const BASE: Quote = {
  id: "00000000-0000-4000-8000-000000000001",
  leadId: "00000000-0000-4000-8000-000000000002",
  version: 1,
  number: null,
  inputs: {},
  lines: [],
  totalHtCents: null,
  vatRateBp: null,
  vatCents: null,
  totalTtcCents: null,
  computedHtCents: null,
  finalHtCents: null,
  estimatedMinutes: null,
  agentsCount: null,
  belowCost: false,
  needsVisit: false,
  description: null,
  coverMessage: null,
  status: "a_valider",
  validatedBy: null,
  validatedAt: null,
  modificationReason: null,
  lossReason: null,
  pdfPath: null,
  createdAt: new Date("2026-12-05T10:00:00Z"),
  updatedAt: new Date("2026-12-05T10:00:00Z"),
};

describe("affichage d'un devis", () => {
  it("devis chiffré : lignes, TVA, temps, hypothèses", () => {
    const view = toQuoteView({
      ...BASE,
      lines: [{ code: "fenetres", label: "Fenêtres", quantity: 6, unitPriceCents: 1000, amountCents: 6000 }],
      totalHtCents: 6000,
      vatRateBp: 2000,
      vatCents: 1200,
      totalTtcCents: 7200,
      estimatedMinutes: 80,
      agentsCount: 1,
      inputs: { resultat: { kind: "devis", vatMention: null, taxCredit: null, onSiteMinutes: 80, assumptions: ["6 fenêtre(s) standard comptée(s)."] } },
    });
    expect(view).toMatchObject({
      statusLabel: "À valider",
      lines: [{ label: "Fenêtres", detail: "6 × 10,00 €", amount: "60,00 €" }],
      totalHt: "60,00 €",
      vat: { label: "TVA (20 %)", amount: "12,00 €" },
      totalTtc: "72,00 €",
      assumptions: ["6 fenêtre(s) standard comptée(s)."],
      visitReasons: [],
    });
    expect(view.workTime).toMatch(/^1\sh\s20 · 1 personne$/);
  });

  it("visite nécessaire : aucun montant, raisons affichées à l'équipe", () => {
    const view = toQuoteView({
      ...BASE,
      needsVisit: true,
      inputs: { resultat: { kind: "visite", reasons: [{ code: "grille_absente", detail: "Aucune grille tarifaire réglée pour cette prestation." }], assumptions: [] } },
    });
    expect(view).toMatchObject({ needsVisit: true, totalHt: null, totalTtc: null, vat: null, workTime: null });
    expect(view.visitReasons).toEqual(["Aucune grille tarifaire réglée pour cette prestation."]);
  });

  it("données illisibles : affichage sans planter", () => {
    const view = toQuoteView({ ...BASE, lines: [{ bad: true }], inputs: { resultat: "?" } });
    expect(view.lines).toEqual([]);
    expect(view.assumptions).toEqual([]);
  });
});
