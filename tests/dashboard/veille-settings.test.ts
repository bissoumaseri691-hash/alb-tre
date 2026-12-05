/** Réglages > « Veille B2B » : codes NAF recherchés et exclus, sociétés sans salarié. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "@/db/testing";
import { insertUser } from "@/lib/crm/test-fixtures";
import { parseNafLines, saveVeilleSettings } from "@/lib/dashboard/veille-settings";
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
    });
    const bad = await saveVeilleSettings(t.db, owner, form([["nafCibles", "Commerce"], ["nafExclus", ""]]));
    expect(bad).toMatchObject({ ok: false });
    expect((await getSetting(t.db, "veille")).nafCibles).toHaveLength(2);
    // Case décochée : absente du formulaire.
    await saveVeilleSettings(t.db, owner, form([["nafCibles", "47 Commerce"], ["nafExclus", ""]]));
    expect(await getSetting(t.db, "veille")).toMatchObject({ nafExclus: [], ecarterSansSalarie: false });
  });

  it("un employé ne peut rien modifier", async () => {
    expect(await saveVeilleSettings(t.db, employee, form([["nafCibles", "62 Informatique"]]))).toMatchObject({ ok: false });
    expect((await getSetting(t.db, "veille")).nafCibles).toEqual([{ code: "47", libelle: "Commerce" }]);
  });
});
