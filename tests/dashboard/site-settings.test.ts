/** Réglages > « Site et prestations » : prestations proposées, secteurs du site, check-list. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "@/db/testing";
import { insertUser } from "@/lib/crm/test-fixtures";
import { parseCitycodes, saveChecklistSettings, saveOfferedServices, saveSitePricesSettings, saveSitePromisesSettings, saveSiteSettings } from "@/lib/dashboard/site-settings";
import { getSetting, seedDefaultSettings } from "@/lib/settings";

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

describe("prestations proposées", () => {
  it("enregistre les prestations cochées, ignore les clés inconnues, en exige au moins une", async () => {
    const ok = await saveOfferedServices(t.db, owner, form([["prestation", "vitres"], ["prestation", "vitres_copropriete"], ["prestation", "inconnue"]]));
    expect(ok.ok).toBe(true);
    expect((await getSetting(t.db, "collecte")).prestationsProposees).toEqual(["vitres", "vitres_copropriete"]);
    expect((await saveOfferedServices(t.db, owner, form([]))).ok).toBe(false);
    expect((await getSetting(t.db, "collecte")).prestationsProposees).toEqual(["vitres", "vitres_copropriete"]);
  });

  it("un employé ne peut rien modifier", async () => {
    expect(await saveOfferedServices(t.db, employee, form([["prestation", "canape"]]))).toMatchObject({ ok: false });
    expect(await saveSiteSettings(t.db, employee, form([["nomZone", "X"]]))).toMatchObject({ ok: false });
    expect(await saveChecklistSettings(t.db, employee, form([["checklist", "X"]]))).toMatchObject({ ok: false });
  });
});

describe("zone présentée sur le site", () => {
  it("lit les codes INSEE (virgules, espaces, Corse) et signale les codes illisibles", () => {
    expect(parseCitycodes("77288, 77285 2A004;77288")).toEqual({ codes: ["77288", "77285", "2A004"] });
    expect(parseCitycodes("77288, Melun, 123")).toEqual({ invalid: ["MELUN", "123"] });
  });

  it("enregistre nom de zone et secteurs, ignore les lignes vides, refuse un secteur incomplet", async () => {
    const result = await saveSiteSettings(
      t.db,
      owner,
      form([
        ["nomZone", "Sud Seine-et-Marne"],
        ["secteur_0_nom", "Secteur Melun"],
        ["secteur_0_ville", "Melun"],
        ["secteur_0_communes", "77288, 77285"],
        ["secteur_1_nom", ""],
        ["secteur_1_ville", ""],
        ["secteur_1_communes", ""],
      ]),
    );
    expect(result.ok).toBe(true);
    expect(await getSetting(t.db, "site")).toEqual({
      nomZone: "Sud Seine-et-Marne",
      secteurs: [{ nom: "Secteur Melun", ville: "Melun", communes: ["77288", "77285"] }],
      afficherTarifs: false,
      whatsapp: "",
      devisSousHeures: 0,
      interventionWeekend: false,
      debutInterventions: null,
      afficherVideos: true,
    });
    expect(await saveSiteSettings(t.db, owner, form([["secteur_0_nom", "Secteur sans ville"]]))).toMatchObject({ ok: false });
    expect(await saveSiteSettings(t.db, owner, form([["secteur_0_nom", "S"], ["secteur_0_ville", "V"], ["secteur_0_communes", "Melun"]]))).toMatchObject({ ok: false });
    expect((await getSetting(t.db, "site")).nomZone).toBe("Sud Seine-et-Marne");
  });
});

describe("page Tarifs du site", () => {
  it("case cochée ou non, sans toucher à la zone ; refusé à un employé", async () => {
    await saveSiteSettings(t.db, owner, form([["nomZone", "Sud Seine-et-Marne"], ["secteur_0_nom", "Secteur Melun"], ["secteur_0_ville", "Melun"], ["secteur_0_communes", "77288"]]));
    expect((await saveSitePricesSettings(t.db, owner, form([["afficherTarifs", "on"]]))).ok).toBe(true);
    expect(await getSetting(t.db, "site")).toMatchObject({ nomZone: "Sud Seine-et-Marne", afficherTarifs: true });
    // Enregistrer la zone garde la page Tarifs telle quelle.
    await saveSiteSettings(t.db, owner, form([["nomZone", "Zone B"], ["secteur_0_nom", "Secteur Melun"], ["secteur_0_ville", "Melun"], ["secteur_0_communes", "77288"]]));
    expect(await getSetting(t.db, "site")).toMatchObject({ nomZone: "Zone B", afficherTarifs: true });
    expect((await saveSitePricesSettings(t.db, owner, form([]))).ok).toBe(true);
    expect((await getSetting(t.db, "site")).afficherTarifs).toBe(false);
    expect(await saveSitePricesSettings(t.db, employee, form([["afficherTarifs", "on"]]))).toMatchObject({ ok: false });
  });
});

describe("promesses du site", () => {
  it("rien n'est annoncé par défaut ; WhatsApp, délai du devis et week-end enregistrés ; refusé à un employé", async () => {
    // Les vidéos de l'accueil sont affichées tant que le dirigeant ne les a pas masquées.
    expect(await getSetting(t.db, "site")).toMatchObject({ whatsapp: "", devisSousHeures: 0, interventionWeekend: false, debutInterventions: null, afficherVideos: true });
    const ok = await saveSitePromisesSettings(t.db, owner, form([["whatsapp", "07 12 34 56 78"], ["devisSousHeures", "24"], ["interventionWeekend", "on"]]));
    expect(ok.ok).toBe(true);
    expect(await getSetting(t.db, "site")).toMatchObject({ whatsapp: "07 12 34 56 78", devisSousHeures: 24, interventionWeekend: true });
    // Numéro ou délai illisible : rien n'est enregistré.
    expect(await saveSitePromisesSettings(t.db, owner, form([["whatsapp", "bientôt"]]))).toMatchObject({ ok: false });
    expect(await saveSitePromisesSettings(t.db, owner, form([["devisSousHeures", "vite"]]))).toMatchObject({ ok: false });
    expect(await saveSitePromisesSettings(t.db, owner, form([["devisSousHeures", "500"]]))).toMatchObject({ ok: false });
    expect((await getSetting(t.db, "site")).devisSousHeures).toBe(24);
    // Date des premières interventions : enregistrée telle quelle, refusée si elle n'existe pas.
    expect((await saveSitePromisesSettings(t.db, owner, form([["devisSousHeures", "24"], ["debutInterventions", "2027-01-01"]]))).ok).toBe(true);
    expect((await getSetting(t.db, "site")).debutInterventions).toBe("2027-01-01");
    expect(await saveSitePromisesSettings(t.db, owner, form([["debutInterventions", "2027-02-31"]]))).toMatchObject({ ok: false });
    expect(await saveSitePromisesSettings(t.db, owner, form([["debutInterventions", "janvier"]]))).toMatchObject({ ok: false });
    expect((await getSetting(t.db, "site")).debutInterventions).toBe("2027-01-01");
    // Case des vidéos cochée : affichées.
    expect((await saveSitePromisesSettings(t.db, owner, form([["afficherVideos", "on"]]))).ok).toBe(true);
    expect((await getSetting(t.db, "site")).afficherVideos).toBe(true);
    // Tout vide : les mentions disparaissent, les vidéos sont masquées.
    expect((await saveSitePromisesSettings(t.db, owner, form([]))).ok).toBe(true);
    expect(await getSetting(t.db, "site")).toMatchObject({ whatsapp: "", devisSousHeures: 0, interventionWeekend: false, debutInterventions: null, afficherVideos: false });
    expect(await saveSitePromisesSettings(t.db, employee, form([["devisSousHeures", "24"]]))).toMatchObject({ ok: false });
  });
});

describe("check-list des interventions", () => {
  it("un point par ligne, lignes vides ignorées, 20 points au plus", async () => {
    expect((await saveChecklistSettings(t.db, owner, form([["checklist", "Protéger les sols\n\n  Vitres intérieures  \nVitres extérieures"]]))).ok).toBe(true);
    expect((await getSetting(t.db, "interventions")).checklist).toEqual(["Protéger les sols", "Vitres intérieures", "Vitres extérieures"]);
    const tooMany = Array.from({ length: 21 }, (_, i) => `Point ${i + 1}`).join("\n");
    expect((await saveChecklistSettings(t.db, owner, form([["checklist", tooMany]]))).ok).toBe(false);
  });
});
