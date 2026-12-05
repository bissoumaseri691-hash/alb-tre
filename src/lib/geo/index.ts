/**
 * Géographie : géocodage (Base Adresse Nationale via la Géoplateforme IGN), distance au dépôt
 * et appartenance à la zone desservie.
 *
 * La logique reçoit ses dépendances en paramètre (`db`, `Geocoder`) : en test, on utilise
 * `createFakeGeocoder()` ou un `fetch` simulé, jamais le réseau.
 */
export { haversineKm, roundKm, isValidGeoPoint, EARTH_RADIUS_KM, type GeoPoint } from "./distance";
export {
  createGeoplateformeGeocoder,
  createFakeGeocoder,
  buildAddressSearch,
  buildMunicipalitySearch,
  cleanPostcode,
  sanitizeQuery,
  GeocodingError,
  GEOPLATEFORME_SEARCH_URL,
  DEFAULT_MIN_SCORE,
  DEFAULT_GEOCODE_TIMEOUT_MS,
  type Geocoder,
  type GeocodeQuery,
  type GeocodeResult,
  type GeoplateformeGeocoderOptions,
} from "./geocoder";
export { evaluateZone, type ZoneVerdict, type ZoneRule, type ZoneArea } from "./zone";
export {
  getActiveServiceArea,
  seedDefaultServiceArea,
  updateServiceArea,
  ServiceAreaPatchSchema,
  NoActiveServiceAreaError,
  DEFAULT_SERVICE_AREA,
  type ServiceAreaPatch,
} from "./service-area";
