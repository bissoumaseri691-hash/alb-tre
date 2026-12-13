/** Réglages > « Veille B2B » : codes NAF recherchés et exclus, sociétés sans salarié. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { settings } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { insertUser } from "@/lib/crm/test-fixtures";
import { parseExactNafLines, parseNafLines, saveVeilleSettings } from "@/lib/dashboard/veille-settings";
import { SETTINGS_DEFAULTS, getSetting, seedDefaultSettings } from "@/lib/settings";

let t: TestDb;
let owner: { id: string; role: "proprietaire" };
let employee: { id: string; role: "employe" };

function form(entries: Array<[string, string]>): FormData {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
}

beforeAll(async () => {
  t = await createTestDb();
  await seedDefaultSettings(t.db);
  owner = { id: (await insertUser(t.db, { role: "proprietaire" })).id, role: "proprietaire" };
  employee = { id: (await insertUser(t.db, { role: "employe" })).id, role: "employe" };
});

afterAll(async () => {
  await t.close();
});

describe("lignes de codes NAF", () => {
  it("accepte « code libellé » avec ou sans séparateur, ignore lignes vides et doublons, signale l'illisible", () => {
    expect(parseNafLines("47.73Z Pharmacies\n\n 4778a — Opticiens \n56 : Restauration\n47.73z Doublon\nPharmacie\n4 Trop court")).toEqual({
      entries: [
        { code: "47.73Z", libelle: "Pharmacies" },
        { code: "4778A", libelle: "Opticiens" },
        { code: "56", libelle: "Restauration" },
      ],
      invalid: ["Pharmacie", "4 Trop court"],
    });
  });

  it("les valeurs par défaut se relisent telles quelles", () => {
    const text = SETTINGS_DEFAULTS.veille.nafCibles.map((e) => `${e.code} ${e.libelle}`).join("\n");
    expect(parseNafLines(text)).toEqual({ entries: SETTINGS_DEFAULTS.veille.nafCibles, invalid: [] });
  });
});

describe("enregistrement", () => {
  it("le propriétaire enregistre ; une ligne illisible bloque tout", async () => {
    const ok = await saveVeilleSettings(t.db, owner, form([["nafCibles", "47 Commerce\n10.71 Boulangeries"], ["nafExclus", "81.2 Nettoyage"], ["ecarterSansSalarie", "on"]]));
    expect(ok.ok).toBe(true);
    expect(await getSetting(t.db, "veille")).toEqual({
      nafCibles: [
        { code: "47", libelle: "Commerce" },
        { code: "10.71", libelle: "Boulangeries" },
      ],
      nafExclus: [{ code: "81.2", libelle: "Nettoyage" }],
      ecarterSansSalarie: true,
      // Champs absents du formulaire : la valeur en place est gardée (valeurs par défaut).
      emailsProspectionParJour: 20,
      relanceProspectionJours: 4,
      derniereProspectionJours: 7,
      commercesParJour: 10,
      commercesRayonKm: 20,
      copieProspection: "",
      // Case décochée ou absente : non. Liste des commerces vide : aucune activité lue.
      rechercheEmailAuto: false,
      commercesNaf: [],
    });
    const bad = await saveVeilleSettings(t.db, owner, form([["nafCibles", "Commerce"], ["nafExclus", ""]]));
    expect(bad).toMatchObject({ ok: false });
    expect((await getSetting(t.db, "veille")).nafCibles).toHaveLength(2);
    // Case décochée : absente du formulaire.
    await saveVeilleSettings(t.db, owner, form([["nafCibles", "47 Commerce"], ["nafExclus", ""]]));
    expect(await getSetting(t.db, "veille")).toMatchObject({ nafExclus: [], ecarterSansSalarie: false });
  });

  it("plafond d'emails de prospection par jour : entier de 0 à 100", async () => {
    expect(await saveVeilleSettings(t.db, owner, form([["nafCibles", "47 Commerce"], ["emailsProspectionParJour", "5"]]))).toMatchObject({ ok: true });
    expect((await getSetting(t.db, "veille")).emailsProspectionParJour).toBe(5);
    for (const bad of ["abc", "-1", "2.5", "500"]) {
      expect(await saveVeilleSettings(t.db, owner, form([["nafCibles", "47 Commerce"], ["emailsProspectionParJour", bad]]))).toMatchObject({ ok: false });
    }
    expect((await getSetting(t.db, "veille")).emailsProspectionParJour).toBe(5);
    await saveVeilleSettings(t.db, owner, form([["nafCibles", "47 Commerce"], ["emailsProspectionParJour", "0"]]));
    expect((await getSetting(t.db, "veille")).emailsProspectionParJour).toBe(0);
  });

  it("commerces du secteur : codes NAF complets (l'annuaire ne cherche que le code exact), de 0 à 16 par jour", async () => {
    expect(parseExactNafLines("1071c Boulangeries\n47.73Z Pharmacies\n47 Commerce")).toEqual({
      entries: [
        { code: "10.71C", libelle: "Boulangeries" },
        { code: "47.73Z", libelle: "Pharmacies" },
      ],
      invalid: ["47 Commerce"],
    });
    const save = (lines: string, perDay: string) => saveVeilleSettings(t.db, owner, form([["nafCibles", "47 Commerce"], ["commercesNaf", lines], ["commercesParJour", perDay]]));
    expect(await save("10.71C Boulangeries", "3")).toMatchObject({ ok: true });
    expect(await getSetting(t.db, "veille")).toMatchObject({ commercesParJour: 3, commercesNaf: [{ code: "10.71C", libelle: "Boulangeries" }] });
    expect(await save("10.71 Boulangeries", "3")).toMatchObject({ ok: false, fieldErrors: { commercesNaf: expect.any(String) } });
    for (const bad of ["17", "-1", "1.5", "abc"]) expect(await save("10.71C Boulangeries", bad)).toMatchObject({ ok: false });
    const radius = (km: string) => saveVeilleSettings(t.db, owner, form([["nafCibles", "47 Commerce"], ["commercesNaf", "10.71C Boulangeries"], ["commercesRayonKm", km]]));
    expect(await radius("20")).toMatchObject({ ok: true });
    expect((await getSetting(t.db, "veille")).commercesRayonKm).toBe(20);
    for (const bad of ["0", "51", "2.5", "abc"]) expect(await radius(bad)).toMatchObject({ ok: false, fieldErrors: { commercesRayonKm: expect.any(String) } });
    expect((await getSetting(t.db, "veille")).commercesParJour).toBe(3);
    expect(await save("10.71C Boulangeries", "0")).toMatchObject({ ok: true });
    expect((await getSetting(t.db, "veille")).commercesParJour).toBe(0);
  });

  it("copie des emails de prospection : adresse valide ou vide", async () => {
    const save = (copy: string) => saveVeilleSettings(t.db, owner, form([["nafCibles", "47 Commerce"], ["copieProspection", copy]]));
    expect(await save(" Dirigeant@Exemple.fr ")).toMatchObject({ ok: true });
    expect((await getSetting(t.db, "veille")).copieProspection).toBe("dirigeant@exemple.fr");
    expect(await save("pas-une-adresse")).toMatchObject({ ok: false, fieldErrors: { copieProspection: expect.any(String) } });
    expect((await getSetting(t.db, "veille")).copieProspection).toBe("dirigeant@exemple.fr");
    expect(await save("")).toMatchObject({ ok: true });
    expect((await getSetting(t.db, "veille")).copieProspection).toBe("");
  });

  it("délais des relances : entiers de 0 à 30 jours, 0 coupe", async () => {
    const save = (relance: string, derniere: string) =>
      saveVeilleSettings(t.db, owner, form([["nafCibles", "47 Commerce"], ["relanceProspectionJours", relance], ["derniereProspectionJours", derniere]]));
    expect(await save("5", "10")).toMatchObject({ ok: true });
    expect(await getSetting(t.db, "veille")).toMatchObject({ relanceProspectionJours: 5, derniereProspectionJours: 10 });
    for (const [relance, derniere] of [["abc", "7"], ["-1", "7"], ["4", "2.5"], ["4", "31"]]) {
      expect(await save(relance, derniere)).toMatchObject({ ok: false });
    }
    expect(await getSetting(t.db, "veille")).toMatchObject({ relanceProspectionJours: 5, derniereProspectionJours: 10 });
    expect(await save("0", "0")).toMatchObject({ ok: true });
    expect(await getSetting(t.db, "veille")).toMatchObject({ relanceProspectionJours: 0, derniereProspectionJours: 0 });
  });

  it("réglage enregistré avant le plafond et les relances (sans ces champs) : relu avec les valeurs par défaut", async () => {
    await t.db.update(settings).set({ value: { nafCibles: [], nafExclus: [], ecarterSansSalarie: false } }).where(eq(settings.key, "veille"));
    expect(await getSetting(t.db, "veille")).toMatchObject({ emailsProspectionParJour: 20, relanceProspectionJours: 4, derniereProspectionJours: 7 });
    await saveVeilleSettings(t.db, owner, form([["nafCibles", "47 Commerce"], ["nafExclus", ""]]));
  });

  it("un employé ne peut rien modifier", async () => {
    expect(await saveVeilleSettings(t.db, employee, form([["nafCibles", "62 Informatique"]]))).toMatchObject({ ok: false });
    expect((await getSetting(t.db, "veille")).nafCibles).toEqual([{ code: "47", libelle: "Commerce" }]);
  });
});
