/**
 * Distance « à vol d'oiseau » entre deux points GPS (formule de haversine).
 * Suffisant pour décider si une adresse est dans le rayon desservi : l'écart avec la
 * distance géodésique sur l'ellipsoïde WGS84 reste inférieur à 0,5 % à cette échelle.
 */

export type GeoPoint = { lat: number; lng: number };

/** Rayon terrestre moyen (IUGG), en kilomètres. */
export const EARTH_RADIUS_KM = 6371.0088;

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Vrai si le point a une latitude et une longitude valides (WGS84, degrés décimaux). */
export function isValidGeoPoint(p: GeoPoint): boolean {
  return (
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    p.lat >= -90 &&
    p.lat <= 90 &&
    p.lng >= -180 &&
    p.lng <= 180
  );
}

/** Distance en kilomètres entre deux points (haversine, sphère de rayon moyen). */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLng / 2) ** 2;
  // min(1, …) : protège asin des erreurs d'arrondi pour des points quasi antipodaux.
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Arrondi au centième de kilomètre (format de `contacts.distance_km`). */
export function roundKm(km: number): number {
  return Math.round((km + Number.EPSILON) * 100) / 100;
}
