import { describe, expect, it } from "vitest";
import { EARTH_RADIUS_KM, evaluateZone, haversineKm, roundKm, type GeoPoint, type ZoneArea } from "@/lib/geo";

// Points vérifiés avec le géocodage de la Géoplateforme (09/11/2026).
const MELUN_HOTEL_DE_VILLE: GeoPoint = { lat: 48.539655, lng: 2.660651 }; // 16 rue Paul Doumer
const PARIS_NOTRE_DAME: GeoPoint = { lat: 48.852991, lng: 2.3489 }; // 6 parvis Notre-Dame
const MELUN_COMMUNE: GeoPoint = { lat: 48.541332, lng: 2.655743 }; // centre de la commune (INSEE 77288)
const SAVIGNY_LE_TEMPLE: GeoPoint = { lat: 48.587726, lng: 2.576659 }; // centre (INSEE 77445)

describe("haversineKm", () => {
  it("utilise le rayon terrestre moyen IUGG", () => {
    expect(EARTH_RADIUS_KM).toBe(6371.0088);
  });

  it("distance nulle pour un même point", () => {
    expect(haversineKm(MELUN_HOTEL_DE_VILLE, MELUN_HOTEL_DE_VILLE)).toBe(0);
  });

  it("mairie de Melun → Notre-Dame de Paris ≈ 41,7 km (référence géodésique WGS84 : 41,72 km)", () => {
    // Référence indépendante : distance géodésique sur l'ellipsoïde WGS84 (formule de Vincenty) = 41,7229 km.
    const d = haversineKm(MELUN_HOTEL_DE_VILLE, PARIS_NOTRE_DAME);
    expect(Math.abs(d - 41.7229)).toBeLessThan(0.5);
    expect(d).toBeGreaterThan(41);
    expect(d).toBeLessThan(42.5);
  });

  it("Paris → Marseille ≈ 660,5 km (référence géodésique WGS84 : 660,49 km)", () => {
    const d = haversineKm({ lat: 48.8566, lng: 2.3522 }, { lat: 43.2965, lng: 5.3698 });
    expect(Math.abs(d - 660.4933)).toBeLessThan(2);
  });

  it("Melun → Savigny-le-Temple ≈ 7,8 km", () => {
    expect(Math.abs(haversineKm(MELUN_COMMUNE, SAVIGNY_LE_TEMPLE) - 7.79)).toBeLessThan(0.1);
  });

  it("est symétrique", () => {
    expect(haversineKm(PARIS_NOTRE_DAME, MELUN_HOTEL_DE_VILLE)).toBeCloseTo(
      haversineKm(MELUN_HOTEL_DE_VILLE, PARIS_NOTRE_DAME),
      10,
    );
  });

  it("points antipodaux : demi-circonférence, sans NaN", () => {
    const d = haversineKm({ lat: 0, lng: 0 }, { lat: 0, lng: 180 });
    expect(d).toBeCloseTo(Math.PI * EARTH_RADIUS_KM, 6);
  });

  it("roundKm arrondit au centième", () => {
    expect(roundKm(41.68267)).toBe(41.68);
    expect(roundKm(1.005)).toBe(1.01);
    expect(roundKm(25)).toBe(25);
  });
});

describe("evaluateZone", () => {
  const area: ZoneArea = {
    depotLat: MELUN_COMMUNE.lat,
    depotLng: MELUN_COMMUNE.lng,
    radiusKm: 25,
    includedCitycodes: ["75104"],
    excludedCitycodes: ["77445"],
  };

  it("dans le rayon → rayon", () => {
    const v = evaluateZone({ ...MELUN_HOTEL_DE_VILLE, citycode: "77288" }, area);
    expect(v).toEqual({ inZone: true, distanceKm: v.distanceKm, rule: "rayon" });
    expect(v.distanceKm).toBeLessThan(1);
  });

  it("hors du rayon → hors_rayon", () => {
    const v = evaluateZone({ ...PARIS_NOTRE_DAME, citycode: "75105" }, area);
    expect(v.inZone).toBe(false);
    expect(v.rule).toBe("hors_rayon");
    expect(v.distanceKm).toBe(roundKm(haversineKm(MELUN_COMMUNE, PARIS_NOTRE_DAME)));
  });

  it("commune incluse → dans la zone même au-delà du rayon", () => {
    const v = evaluateZone({ ...PARIS_NOTRE_DAME, citycode: "75104" }, area);
    expect(v).toMatchObject({ inZone: true, rule: "commune_incluse" });
    expect(v.distanceKm).toBeGreaterThan(25);
  });

  it("commune exclue → hors zone même dans le rayon", () => {
    const v = evaluateZone({ ...SAVIGNY_LE_TEMPLE, citycode: "77445" }, area);
    expect(v).toMatchObject({ inZone: false, rule: "commune_exclue" });
    expect(v.distanceKm).toBeLessThan(10);
  });

  it("l'exclusion l'emporte sur l'inclusion", () => {
    const v = evaluateZone(
      { ...SAVIGNY_LE_TEMPLE, citycode: "77445" },
      { ...area, includedCitycodes: ["77445"], excludedCitycodes: ["77445"] },
    );
    expect(v.rule).toBe("commune_exclue");
    expect(v.inZone).toBe(false);
  });

  it("sans code commune : seul le rayon compte", () => {
    expect(evaluateZone(SAVIGNY_LE_TEMPLE, area).rule).toBe("rayon");
    expect(evaluateZone({ ...SAVIGNY_LE_TEMPLE, citycode: null }, area).rule).toBe("rayon");
    expect(evaluateZone({ ...SAVIGNY_LE_TEMPLE, citycode: "  " }, area).rule).toBe("rayon");
  });

  it("distance exactement égale au rayon → dans la zone ; distance arrondie à 2 décimales", () => {
    const d = roundKm(haversineKm(MELUN_COMMUNE, SAVIGNY_LE_TEMPLE));
    expect(evaluateZone(SAVIGNY_LE_TEMPLE, { ...area, radiusKm: d })).toMatchObject({ inZone: true, rule: "rayon" });
    expect(evaluateZone(SAVIGNY_LE_TEMPLE, { ...area, radiusKm: d - 0.01 })).toMatchObject({
      inZone: false,
      rule: "hors_rayon",
    });
    const v = evaluateZone(PARIS_NOTRE_DAME, area);
    expect(Number.isInteger(Math.round(v.distanceKm * 100))).toBe(true);
    expect(v.distanceKm).toBe(Math.round(v.distanceKm * 100) / 100);
  });

  it("refuse des coordonnées invalides", () => {
    expect(() => evaluateZone({ lat: Number.NaN, lng: 2 }, area)).toThrow(RangeError);
    expect(() => evaluateZone({ lat: 95, lng: 2 }, area)).toThrow(RangeError);
    expect(() => evaluateZone(MELUN_COMMUNE, { ...area, depotLng: 400 })).toThrow(RangeError);
  });
});
