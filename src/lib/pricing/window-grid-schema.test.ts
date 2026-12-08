import { describe, expect, it } from "vitest";
import { WindowGridSchema } from "./window-grid-schema";

const OLD_GRID = {
  articles: { fenetres: { prixCents: 1000, minutes: 8 }, portesFenetres: null, baies: null, fenetresToit: null, vitrines: null, portesVitrees: null, entrees: null },
  cotesBp: { les_deux: 10000, exterieur: 6000, interieur: 5000 },
  salissureBp: { leger: 10000, standard: 10000, tres_sale: 12500 },
  petitsCarreauxBp: 5000,
  encadrementsBp: 2000,
  veranda: null,
  hauteurBp: { plain_pied: 0, un_etage: 0, plusieurs_etages: null },
  etageSansAscenseur: { aPartirDe: 3, parEtageCents: 500 },
  frequenceRemiseBp: { une_fois: 0, mensuel: 1500, trimestriel: 1000, semestriel: 500 },
  visiteAuDelaDeVitres: null,
};

describe("WindowGridSchema", () => {
  it("une grille enregistrée avant le 8 décembre 2026 reste lisible, sans les champs ajoutés", () => {
    const parsed = WindowGridSchema.parse(OLD_GRID);
    expect(parsed).toEqual(OLD_GRID);
    expect(parsed.remiseDesLe2ePassage).toBeUndefined();
  });

  it("champs ajoutés : fin de chantier, minimum du passage unique, remise dès le 2e passage", () => {
    const grid = { ...OLD_GRID, finDeChantierBp: 4000, minimumPonctuelCents: 8000, remiseDesLe2ePassage: true };
    expect(WindowGridSchema.parse(grid)).toEqual(grid);
    expect(WindowGridSchema.safeParse({ ...OLD_GRID, minimumPonctuelCents: -1 }).success).toBe(false);
    expect(WindowGridSchema.safeParse({ ...OLD_GRID, remiseDesLe2ePassage: "oui" }).success).toBe(false);
  });
});
