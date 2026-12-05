import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { serviceAreas } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import {
  DEFAULT_SERVICE_AREA,
  evaluateZone,
  getActiveServiceArea,
  NoActiveServiceAreaError,
  seedDefaultServiceArea,
  updateServiceArea,
} from "@/lib/geo";

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  await t.db.delete(serviceAreas);
});

describe("zone desservie", () => {
  it("aucune zone active → erreur explicite", async () => {
    await expect(getActiveServiceArea(t.db)).rejects.toBeInstanceOf(NoActiveServiceAreaError);
  });

  it("seed : insère la zone de départ (Melun, 25 km) si aucune zone n'existe", async () => {
    await seedDefaultServiceArea(t.db);
    const area = await getActiveServiceArea(t.db);
    expect(area).toMatchObject({
      name: "Zone principale",
      depotLabel: "Melun (77) — adresse du dépôt à préciser",
      depotLat: 48.541332,
      depotLng: 2.655743,
      radiusKm: 25,
      includedCitycodes: [],
      excludedCitycodes: [],
      travelFees: {},
      active: true,
    });
    // Le dépôt par défaut est bien à Melun : la mairie (16 rue Paul Doumer) est dans la zone, à moins d'1 km.
    const v = evaluateZone({ lat: 48.539655, lng: 2.660651, citycode: "77288" }, area);
    expect(v.inZone).toBe(true);
    expect(v.distanceKm).toBeLessThan(1);
  });

  it("seed : idempotent, n'écrase jamais une zone existante (même inactive)", async () => {
    await seedDefaultServiceArea(t.db);
    const area = await getActiveServiceArea(t.db);
    await updateServiceArea(t.db, area.id, { radiusKm: 30, active: false });
    await seedDefaultServiceArea(t.db);
    const rows = await t.db.select().from(serviceAreas);
    expect(rows).toHaveLength(1);
    expect(rows[0].radiusKm).toBe(30);
    expect(rows[0].active).toBe(false);
  });

  it("plusieurs zones actives : la plus ancienne fait foi ; les zones inactives sont ignorées", async () => {
    // Dates explicites : sous PGlite, deux insertions successives peuvent recevoir le même
    // `now()` ; l'égalité serait alors départagée par l'uuid (aléatoire) et le test instable.
    await t.db
      .insert(serviceAreas)
      .values({ ...DEFAULT_SERVICE_AREA, name: "Inactive", active: false, createdAt: new Date("2026-01-01T00:00:00Z") });
    await t.db
      .insert(serviceAreas)
      .values({ ...DEFAULT_SERVICE_AREA, name: "Première", createdAt: new Date("2026-02-01T00:00:00Z") });
    await t.db
      .insert(serviceAreas)
      .values({ ...DEFAULT_SERVICE_AREA, name: "Seconde", createdAt: new Date("2026-03-01T00:00:00Z") });
    expect((await getActiveServiceArea(t.db)).name).toBe("Première");
  });

  it("updateServiceArea : validation Zod et communes dédoublonnées", async () => {
    await seedDefaultServiceArea(t.db);
    const area = await getActiveServiceArea(t.db);
    const updated = await updateServiceArea(t.db, area.id, {
      depotLabel: "12 rue du Dépôt 77000 Melun",
      includedCitycodes: ["75104", "75104", "2A004"],
      excludedCitycodes: ["77445"],
    });
    expect(updated.includedCitycodes).toEqual(["75104", "2A004"]);
    expect(updated.excludedCitycodes).toEqual(["77445"]);

    await expect(updateServiceArea(t.db, area.id, { radiusKm: -1 })).rejects.toThrow();
    await expect(updateServiceArea(t.db, area.id, { includedCitycodes: ["Melun"] })).rejects.toThrow();
    await expect(
      updateServiceArea(t.db, area.id, { includedCitycodes: ["77445"], excludedCitycodes: ["77445"] }),
    ).rejects.toThrow(/à la fois incluse et exclue/);
    await expect(
      updateServiceArea(t.db, "00000000-0000-4000-8000-000000000000", { radiusKm: 10 }),
    ).rejects.toThrow(/introuvable/);
    // Champ inconnu refusé.
    await expect(updateServiceArea(t.db, area.id, { id: "x" } as never)).rejects.toThrow();
  });
});
