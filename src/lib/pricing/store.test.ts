import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { priceRules, serviceAreas } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { seedDefaultServiceArea } from "@/lib/geo";
import { SETTINGS_DEFAULTS, setSetting } from "@/lib/settings";
import { windowPricingInput } from "./input";
import { loadPricingConfig, loadWindowGrid, saveWindowGrid } from "./store";
import type { WindowGrid } from "./window-grid";

const GRID: WindowGrid = {
  articles: {
    fenetres: { prixCents: 1000, minutes: 6 },
    portesFenetres: { prixCents: 1500, minutes: 8 },
    baies: { prixCents: 2500, minutes: 12 },
    fenetresToit: null,
    vitrines: null,
    portesVitrees: null,
    entrees: null,
  },
  cotesBp: { les_deux: 10000, exterieur: 6000, interieur: 5000 },
  salissureBp: { leger: 10000, standard: 10000, tres_sale: 13000 },
  petitsCarreauxBp: 5000,
  encadrementsBp: 0,
  veranda: null,
  hauteurBp: { plain_pied: 0, un_etage: 1000, plusieurs_etages: null },
  etageSansAscenseur: { aPartirDe: 3, parEtageCents: 0 },
  frequenceRemiseBp: { une_fois: 0, mensuel: 0, trimestriel: 0, semestriel: 1000 },
  visiteAuDelaDeVitres: null,
};

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
  await seedDefaultServiceArea(t.db);
});

afterAll(async () => {
  await t.close();
});

describe("grille en base", () => {
  it("aucune grille au départ : rien n'est inventé", async () => {
    expect(await loadWindowGrid(t.db, "vitres")).toBeNull();
    expect(await loadWindowGrid(t.db, "canape")).toBeNull();
  });

  it("enregistre, relit, et garde l'ancienne grille inactive", async () => {
    await saveWindowGrid(t.db, "vitres", GRID, 6000);
    expect(await loadWindowGrid(t.db, "vitres")).toMatchObject({ grid: GRID, minimumCents: 6000 });
    await saveWindowGrid(t.db, "vitres", { ...GRID, petitsCarreauxBp: 4000 }, 5000);
    const current = await loadWindowGrid(t.db, "vitres");
    expect(current).toMatchObject({ minimumCents: 5000, grid: { petitsCarreauxBp: 4000 } });
    const rows = await t.db.select().from(priceRules).where(eq(priceRules.service, "vitres"));
    expect(rows.filter((r) => r.active)).toHaveLength(1);
    expect(rows).toHaveLength(2);
  });

  it("refuse une grille invalide ou une prestation qui n'est pas des vitres", async () => {
    await expect(saveWindowGrid(t.db, "vitres", { ...GRID, petitsCarreauxBp: -1 }, 6000)).rejects.toThrow();
    await expect(saveWindowGrid(t.db, "canape", GRID, 6000)).rejects.toThrow("vitres");
    await expect(saveWindowGrid(t.db, "vitres", GRID, 12.5)).rejects.toThrow();
  });

  it("une grille illisible en base n'est jamais utilisée", async () => {
    await t.db.insert(priceRules).values({ service: "vitres_copropriete", unit: "piece", unitPriceCents: 0, surcharges: { articles: "?" }, active: true });
    expect(await loadWindowGrid(t.db, "vitres_copropriete")).toBeNull();
    await t.db.delete(priceRules).where(and(eq(priceRules.service, "vitres_copropriete")));
  });
});

describe("réglages du moteur", () => {
  it("valeurs de départ, puis TVA en franchise et frais de déplacement de la zone", async () => {
    expect(await loadPricingConfig(t.db)).toMatchObject({ tvaMode: "assujetti", plancherHoraireCents: 2600, travelFees: { tranches: [] } });
    await setSetting(t.db, "devis", { ...SETTINGS_DEFAULTS.devis, tvaMode: "franchise" }, null);
    await t.db.update(serviceAreas).set({ travelFees: { tranches: [{ jusquaKm: 10, montantCents: 0 }, { jusquaKm: 20, montantCents: 900 }] } });
    expect(await loadPricingConfig(t.db)).toMatchObject({ tvaMode: "franchise", travelFees: { tranches: [{ jusquaKm: 10, montantCents: 0 }, { jusquaKm: 20, montantCents: 900 }] } });
  });

  it("crédit d'impôt : refusé sans numéro de déclaration", async () => {
    await expect(setSetting(t.db, "devis", { ...SETTINGS_DEFAULTS.devis, sapActif: true, sapNumeroDeclaration: "" }, null)).rejects.toThrow();
  });
});

describe("entrée du moteur depuis une demande", () => {
  const base = { service: "vitres", options: {}, quantity: null, soilingLevel: null, floor: null, hasElevator: null, distanceKm: 7.5 };

  it("détail du formulaire du site", () => {
    const vitres = { lieu: "maison", quantites: { fenetres: 6, baies: 1 }, cotes: "exterieur", options: ["veranda"] };
    const i = windowPricingInput({ ...base, options: { vitres }, quantity: 7, soilingLevel: "tres_sale" }, "particulier");
    expect(i).toMatchObject({ service: "vitres", clientType: "particulier", details: vitres, soilingLevel: "tres_sale", distanceKm: 7.5, assumptions: [] });
  });

  it("seulement un nombre de vitres : autant de fenêtres standard, hypothèse signalée", () => {
    const i = windowPricingInput({ ...base, quantity: 9 }, null);
    expect(i?.details).toEqual({ lieu: "maison", quantites: { fenetres: 9 }, options: [] });
    expect(i?.assumptions).toEqual(["Pas de détail par type de vitre : 9 fenêtre(s) standard comptée(s)."]);
    expect(windowPricingInput({ ...base, service: "vitres_professionnels", quantity: 4 }, "pro")?.details.lieu).toBe("commerce");
  });

  it("quantité corrigée sur la fiche : signalée ; détail d'une autre prestation : ignoré", () => {
    const vitres = { lieu: "maison", quantites: { fenetres: 6 }, options: [] };
    expect(windowPricingInput({ ...base, options: { vitres }, quantity: 8 }, null)?.assumptions?.[0]).toContain("Quantité de la fiche (8)");
    const shop = windowPricingInput({ ...base, service: "vitres_professionnels", options: { vitres }, quantity: 6 }, "pro");
    expect(shop?.details).toEqual({ lieu: "commerce", quantites: { fenetres: 6 }, options: [] });
  });

  it("formulaire court (Meta) : lieu et fréquence repris s'ils correspondent à la prestation", () => {
    const flat = windowPricingInput({ ...base, quantity: 5, options: { indications: { lieu: "appartement", frequence: "trimestriel" } } }, null);
    expect(flat?.details).toEqual({ lieu: "appartement", quantites: { fenetres: 5 }, options: [], frequence: "trimestriel" });
    // Lieu d'une autre prestation (commerce pour des vitres de particulier) : lieu par défaut, fréquence gardée.
    const mismatch = windowPricingInput({ ...base, quantity: 5, options: { indications: { lieu: "commerce", frequence: "mensuel" } } }, null);
    expect(mismatch?.details).toEqual({ lieu: "maison", quantites: { fenetres: 5 }, options: [], frequence: "mensuel" });
    // Indications illisibles : ignorées.
    expect(windowPricingInput({ ...base, quantity: 5, options: { indications: { lieu: "chateau" } } }, null)?.details).toEqual({ lieu: "maison", quantites: { fenetres: 5 }, options: [] });
  });

  it("prestation qui n'est pas des vitres : pas de calcul", () => {
    expect(windowPricingInput({ ...base, service: "canape" }, null)).toBeNull();
    expect(windowPricingInput({ ...base, service: null }, null)).toBeNull();
  });
});
