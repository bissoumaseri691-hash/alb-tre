import type { ServiceArea } from "@/db/schema";
import { haversineKm, isValidGeoPoint, roundKm, type GeoPoint } from "./distance";

/**
 * Verdict de zone pour un lieu d'intervention.
 * - `commune_exclue` : commune toujours exclue (prioritaire sur tout le reste) ;
 * - `commune_incluse` : commune toujours incluse, même au-delà du rayon ;
 * - `rayon` / `hors_rayon` : sinon, comparaison de la distance au dépôt avec le rayon.
 */
export type ZoneRule = "rayon" | "hors_rayon" | "commune_incluse" | "commune_exclue";

export type ZoneVerdict = { inZone: boolean; distanceKm: number; rule: ZoneRule };

export type ZoneArea = Pick<
  ServiceArea,
  "depotLat" | "depotLng" | "radiusKm" | "includedCitycodes" | "excludedCitycodes"
>;

/**
 * Évalue si un point est dans la zone desservie.
 *
 * Ordre de priorité : commune exclue → commune incluse → rayon autour du dépôt.
 * La distance est arrondie au centième de km ; la comparaison au rayon se fait sur la
 * valeur arrondie, pour que la distance affichée et le verdict restent cohérents.
 */
export function evaluateZone(point: GeoPoint & { citycode?: string | null }, area: ZoneArea): ZoneVerdict {
  const depot: GeoPoint = { lat: area.depotLat, lng: area.depotLng };
  if (!isValidGeoPoint(point)) throw new RangeError("Coordonnées du lieu invalides.");
  if (!isValidGeoPoint(depot)) throw new RangeError("Coordonnées du dépôt invalides (zone desservie).");

  const distanceKm = roundKm(haversineKm(depot, point));
  const citycode = point.citycode?.trim() || null;

  if (citycode && area.excludedCitycodes.includes(citycode)) {
    return { inZone: false, distanceKm, rule: "commune_exclue" };
  }
  if (citycode && area.includedCitycodes.includes(citycode)) {
    return { inZone: true, distanceKm, rule: "commune_incluse" };
  }
  return distanceKm <= Number(area.radiusKm)
    ? { inZone: true, distanceKm, rule: "rayon" }
    : { inZone: false, distanceKm, rule: "hors_rayon" };
}
