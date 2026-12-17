/**
 * Réglages > Grille tarifaire : lecture des formulaires (euros, pourcentages, champs vides),
 * enregistrement, droits du propriétaire.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serviceAreas, users } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import type { CurrentUser } from "@/lib/auth/types";
import {
  parseTravelRows,
  parseWindowGridForm,
  saveContractSettings,
  saveDevisSettings,
  saveTravelFees,
  saveWelcomeOfferSettings,
  saveWindowGridSettings,
  windowGridFields,
} from "@/lib/dashboard/pricing-settings";
import { seedDefaultServiceArea } from "@/lib/geo";
import { loadPricingConfig, loadWindowGrid } from "@/lib/pricing";
import { getSetting } from "@/lib/settings";

const owner: Pick<CurrentUser, "id" | "role"> = { id: randomUUID(), role: "proprietaire" };
const employee: Pick<CurrentUser, "id" | "role"> = { id: randomUUID(), role: "employe" };

function form(values: Record<string, string | string[]>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value)) for (const v of value) data.append(key, v);
    else data.set(key, value);
  }
  return data;
}

const HOME_GRID = {
  service: "vitres",
  prix_fenetres: "12,50",
  minutes_fenetres: "6",
  prix_portesFenetres: "15",
  minutes_portesFenetres: "8",
  prix_baies: "25",
  minutes_baies: "12",
  prix_fenetresToit: "",
  minutes_fenetresToit: "",
  cotes_les_deux: "100",
  cotes_exterieur: "60",
  cotes_interieur: "50",
  salissure_leger: "90",
  salissure_standard: "",
  salissure_tres_sale: "150",
  petitsCarreaux: "50",
  encadrements: "20",
  veranda_prix: "40",
  veranda_minutes: "45",
  verandaToit_prix: "70,50",
  verandaToit_minutes: "90",
  verandaToitGrande_prix: "",
  hauteur_plain_pied: "0",
  hauteur_un_etage: "10",
  hauteur_plusieurs_etages: "",
  etage_aPartirDe: "3",
  etage_prix: "3",
  frequence_une_fois: "",
  frequence_mensuel: "20",
  frequence_trimestriel: "15",
  frequence_semestriel: "10",
  minimum: "60",
  visiteAuDela: "",
};

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
  await t.db.insert(users).values({ id: owner.id, email: "patron@exemple.fr", role: "proprietaire" });
  await seedDefaultServiceArea(t.db);
});

afterAll(async () => {
  await t.close();
});

describe("champs proposés", () => {
  it("selon la prestation : types de vitres, options et accès", () => {
    expect(windowGridFields("vitres")).toEqual({
      items: ["fenetres", "portesFenetres", "baies", "fenetresToit"],
      extras: ["veranda", "petitsCarreaux", "encadrements", "finDeChantier"],
      height: true,
      floors: true,
    });
    expect(windowGridFields("vitres_professionnels")).toEqual({ items: ["fenetres", "vitrines", "portesVitrees"], extras: ["encadrements", "finDeChantier"], height: true, floors: false });
    expect(windowGridFields("vitres_copropriete").items).toEqual(["fenetres", "portesVitrees", "entrees"]);
  });
});

describe("grille des vitres", () => {
  it("lit les euros et les pourcentages sans flottant ; vide = sans ajustement, ou sur visite pour la hauteur", () => {
    const r = parseWindowGridForm("vitres", HOME_GRID);
    if (!r.ok) throw new Error(JSON.stringify(r.fieldErrors));
    expect(r.minimumCents).toBe(6000);
    expect(r.grid.articles).toEqual({
      fenetres: { prixCents: 1250, minutes: 6 },
      portesFenetres: { prixCents: 1500, minutes: 8 },
      baies: { prixCents: 2500, minutes: 12 },
      fenetresToit: null,
      vitrines: null,
      portesVitrees: null,
      entrees: null,
    });
    expect(r.grid).toMatchObject({
      cotesBp: { les_deux: 10000, exterieur: 6000, interieur: 5000 },
      salissureBp: { leger: 9000, standard: 10000, tres_sale: 15000 },
      petitsCarreauxBp: 5000,
      encadrementsBp: 2000,
      veranda: { prixCents: 4000, minutes: 45 },
      verandaToit: { prixCents: 7050, minutes: 90 },
      hauteurBp: { plain_pied: 0, un_etage: 1000, plusieurs_etages: null },
      etageSansAscenseur: { aPartirDe: 3, parEtageCents: 300 },
      frequenceRemiseBp: { une_fois: 0, mensuel: 2000, trimestriel: 1500, semestriel: 1000 },
      visiteAuDelaDeVitres: null,
    });
  });

  it("fin de chantier, minimum du passage unique, remise dès le 2e passage : lus s'ils sont remplis, absents sinon", () => {
    const plain = parseWindowGridForm("vitres", HOME_GRID);
    if (!plain.ok) throw new Error(JSON.stringify(plain.fieldErrors));
    expect(plain.grid).not.toHaveProperty("finDeChantierBp");
    expect(plain.grid).not.toHaveProperty("minimumPonctuelCents");
    expect(plain.grid).not.toHaveProperty("remiseDesLe2ePassage");
    const r = parseWindowGridForm("vitres", { ...HOME_GRID, finDeChantier: "40", minimumPonctuel: "80", remiseDesLe2ePassage: "on" });
    if (!r.ok) throw new Error(JSON.stringify(r.fieldErrors));
    expect(r.grid).toMatchObject({ finDeChantierBp: 4000, minimumPonctuelCents: 8000, remiseDesLe2ePassage: true });
    expect(r.minimumCents).toBe(6000);
    const bad = parseWindowGridForm("vitres", { ...HOME_GRID, finDeChantier: "beaucoup", minimumPonctuel: "-1" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.fieldErrors).sort()).toEqual(["finDeChantier", "minimumPonctuel"]);
  });

  it("refuse des valeurs illisibles, avec un message par champ", () => {
    const r = parseWindowGridForm("vitres", { ...HOME_GRID, prix_baies: "25,999", cotes_exterieur: "soixante", minimum: "-5", visiteAuDela: "0" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.fieldErrors).sort()).toEqual(["cotes_exterieur", "minimum", "prix_baies", "visiteAuDela"]);
    expect(r.fieldErrors.prix_baies).toContain("baies vitrées");
  });

  it("au moins un type de vitre chiffré", () => {
    const empty = Object.fromEntries(Object.entries(HOME_GRID).map(([k, v]) => [k, k.startsWith("prix_") ? "" : v]));
    const r = parseWindowGridForm("vitres", empty);
    expect(r.ok).toBe(false);
  });

  it("enregistre pour le propriétaire seulement", async () => {
    expect((await saveWindowGridSettings(t.db, employee, form(HOME_GRID))).ok).toBe(false);
    expect(await saveWindowGridSettings(t.db, owner, form(HOME_GRID))).toEqual({ ok: true, message: "Grille enregistrée. Les prochains devis l'utiliseront." });
    expect(await loadWindowGrid(t.db, "vitres")).toMatchObject({ minimumCents: 6000, grid: { petitsCarreauxBp: 5000 } });
    expect((await saveWindowGridSettings(t.db, owner, form({ ...HOME_GRID, service: "canape" }))).ok).toBe(false);
  });
});

describe("réglages des devis", () => {
  const DEVIS = { tvaMode: "franchise", tauxTvaParticulier: "20", tauxTvaPro: "20", plancherHoraire: "26", validiteJours: "30", seuilDeuxAgentsMinutes: "240" };

  it("franchise de TVA, plancher et équipe", async () => {
    expect((await saveDevisSettings(t.db, owner, form(DEVIS))).ok).toBe(true);
    expect(await getSetting(t.db, "devis")).toMatchObject({ tvaMode: "franchise", plancherHoraireCents: 2600, sapActif: false });
  });

  it("crédit d'impôt : numéro de déclaration obligatoire ; employé refusé", async () => {
    const r = await saveDevisSettings(t.db, owner, form({ ...DEVIS, sapActif: "on", sapNumeroDeclaration: "" }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.fieldErrors ?? {})).toEqual(["sapNumeroDeclaration"]);
    expect((await saveDevisSettings(t.db, owner, form({ ...DEVIS, sapActif: "on", sapNumeroDeclaration: "SAP123456789" }))).ok).toBe(true);
    expect((await saveDevisSettings(t.db, employee, form(DEVIS))).ok).toBe(false);
  });

  it("coopérative de services à la personne : nom, TVA (10 % si le champ est vide), avance immédiate", async () => {
    const coop = { ...DEVIS, sapActif: "on", sapNumeroDeclaration: "SAP123456789", sapCooperative: " Coop Exemple ", sapAvanceImmediate: "on" };
    expect((await saveDevisSettings(t.db, owner, form(coop))).ok).toBe(true);
    expect(await getSetting(t.db, "devis")).toMatchObject({ sapCooperative: "Coop Exemple", sapCooperativeTvaBp: 1000, sapAvanceImmediate: true });
    // Le moteur reçoit la coopérative : les particuliers sont facturés avec sa TVA.
    expect((await loadPricingConfig(t.db)).sap).toEqual({ actif: true, numeroDeclaration: "SAP123456789", cooperative: { nom: "Coop Exemple", tauxTvaBp: 1000 } });
    expect((await saveDevisSettings(t.db, owner, form({ ...coop, sapCooperativeTva: "5,5" }))).ok).toBe(true);
    expect((await getSetting(t.db, "devis")).sapCooperativeTvaBp).toBe(550);
    expect((await saveDevisSettings(t.db, owner, form({ ...coop, sapCooperativeTva: "beaucoup" }))).ok).toBe(false);
    // Lien de la coopérative : https seulement.
    expect((await saveDevisSettings(t.db, owner, form({ ...coop, sapCooperativeLien: " https://coop-exemple.fr/avance/ " }))).ok).toBe(true);
    expect((await getSetting(t.db, "devis")).sapCooperativeLien).toBe("https://coop-exemple.fr/avance/");
    const badLink = await saveDevisSettings(t.db, owner, form({ ...coop, sapCooperativeLien: "coop-exemple.fr" }));
    expect(badLink.ok).toBe(false);
    if (!badLink.ok) expect(Object.keys(badLink.fieldErrors ?? {})).toEqual(["sapCooperativeLien"]);
    // Sans coopérative : déclaration en propre, aucune TVA ajoutée par ce biais.
    expect((await saveDevisSettings(t.db, owner, form({ ...DEVIS, sapActif: "on", sapNumeroDeclaration: "SAP123456789" }))).ok).toBe(true);
    expect((await loadPricingConfig(t.db)).sap.cooperative).toBeNull();
    expect((await getSetting(t.db, "devis")).sapAvanceImmediate).toBe(false);
  });
});

describe("frais de déplacement", () => {
  it("lit les tranches (lignes vides ignorées), les trie, refuse les doublons", () => {
    expect(parseTravelRows(form({ trancheKm: ["18", "", "10"], trancheMontant: ["8", "", "0"] }))).toEqual({
      fees: { tranches: [{ jusquaKm: 10, montantCents: 0 }, { jusquaKm: 18, montantCents: 800 }] },
    });
    expect(parseTravelRows(form({ trancheKm: ["10", "10"], trancheMontant: ["0", "5"] }))).toHaveProperty("error");
    expect(parseTravelRows(form({ trancheKm: ["dix"], trancheMontant: ["0"] }))).toHaveProperty("error");
  });

  it("enregistre sur la zone active, lu par le moteur", async () => {
    expect((await saveTravelFees(t.db, owner, form({ trancheKm: ["10", "18"], trancheMontant: ["0", "8,50"] }))).ok).toBe(true);
    expect((await loadPricingConfig(t.db)).travelFees.tranches).toEqual([{ jusquaKm: 10, montantCents: 0 }, { jusquaKm: 18, montantCents: 850 }]);
    const [area] = await t.db.select().from(serviceAreas).limit(1);
    expect(area.travelFees).toEqual({ tranches: [{ jusquaKm: 10, montantCents: 0 }, { jusquaKm: 18, montantCents: 850 }] });
    expect((await saveTravelFees(t.db, employee, form({ trancheKm: ["5"], trancheMontant: ["0"] }))).ok).toBe(false);
  });
});

describe("offre de bienvenue", () => {
  const OFFER = { active: "on", remise: "20", du: "2026-12-08", au: "2026-12-31", libelle: "Offre de bienvenue, 1re intervention", lieux: ["maison"] };

  it("désactivée par défaut", async () => {
    expect(await getSetting(t.db, "offreBienvenue")).toMatchObject({ active: false, remiseBp: 2000, du: null, au: null, lieux: ["maison"] });
  });

  it("enregistre taux, dates et lieux ; dates vides = sans limite", async () => {
    expect((await saveWelcomeOfferSettings(t.db, owner, form(OFFER))).ok).toBe(true);
    expect(await getSetting(t.db, "offreBienvenue")).toEqual({
      active: true,
      remiseBp: 2000,
      du: "2026-12-08",
      au: "2026-12-31",
      lieux: ["maison"],
      libelle: "Offre de bienvenue, 1re intervention",
    });
    expect((await saveWelcomeOfferSettings(t.db, owner, form({ ...OFFER, du: "", au: "", lieux: ["appartement", "maison"] }))).ok).toBe(true);
    expect(await getSetting(t.db, "offreBienvenue")).toMatchObject({ du: null, au: null, lieux: ["maison", "appartement"] });
  });

  it("refuse une remise hors 1-50 %, des dates à l'envers, aucun lieu ; employé refusé", async () => {
    const fields = async (values: Record<string, string | string[]>) => {
      const r = await saveWelcomeOfferSettings(t.db, owner, form(values));
      return r.ok ? [] : Object.keys(r.fieldErrors ?? {});
    };
    expect(await fields({ ...OFFER, remise: "60" })).toEqual(["remise"]);
    expect(await fields({ ...OFFER, du: "2026-12-31", au: "2026-12-08" })).toEqual(["au"]);
    expect(await fields({ ...OFFER, lieux: [] })).toEqual(["lieux"]);
    expect(await fields({ ...OFFER, au: "2026-02-30" })).toEqual(["au"]);
    expect((await saveWelcomeOfferSettings(t.db, employee, form(OFFER))).ok).toBe(false);
  });
});

describe("contrat d'entretien", () => {
  const CONTRACT = {
    dureeMois: "12",
    preavisJours: "30",
    delaiReportHeures: "48",
    garantie: "Repassage gratuit sous 48 heures.",
    mediateur: "  Médiateur Exemple, 1 rue X, 75000 Paris  ",
    clausesSupplementaires: "",
  };

  it("enregistre les clauses (textes nettoyés)", async () => {
    expect((await saveContractSettings(t.db, owner, form(CONTRACT))).ok).toBe(true);
    expect(await getSetting(t.db, "contrat")).toEqual({
      dureeMois: 12,
      preavisJours: 30,
      delaiReportHeures: 48,
      garantie: "Repassage gratuit sous 48 heures.",
      mediateur: "Médiateur Exemple, 1 rue X, 75000 Paris",
      clausesSupplementaires: "",
    });
  });

  it("refuse des nombres hors limites ; employé refusé", async () => {
    const fields = async (values: Record<string, string>) => {
      const r = await saveContractSettings(t.db, owner, form(values));
      return r.ok ? [] : Object.keys(r.fieldErrors ?? {});
    };
    expect(await fields({ ...CONTRACT, dureeMois: "36" })).toEqual(["dureeMois"]);
    expect(await fields({ ...CONTRACT, preavisJours: "-1" })).toEqual(["preavisJours"]);
    expect(await fields({ ...CONTRACT, delaiReportHeures: "abc" })).toEqual(["delaiReportHeures"]);
    expect((await saveContractSettings(t.db, employee, form(CONTRACT))).ok).toBe(false);
  });
});
