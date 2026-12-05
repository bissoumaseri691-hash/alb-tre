/**
 * Réponses RÉELLES du service de géocodage de la Géoplateforme (data.geopf.fr/geocodage/search),
 * capturées le 09/11/2026, pour tester le client sans réseau.
 */

/** q=2 rue Paul Doumer 77000 Melun, autocomplete=0 */
export const ADDRESS_MELUN_RESPONSE = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [2.661763, 48.539221] },
      properties: {
        label: "2 Rue Paul Doumer 77000 Melun",
        score: 0.96753,
        housenumber: "2",
        id: "77288_1290_00002",
        banId: "8a6fd76f-2777-4457-b41c-dc71e5c355a2",
        name: "2 Rue Paul Doumer",
        postcode: "77000",
        citycode: "77288",
        x: 675031.21,
        y: 6826607.66,
        city: "Melun",
        context: "77, Seine-et-Marne, Île-de-France",
        type: "housenumber",
        importance: 0.64283,
        depcode: "77",
        street: "Rue Paul Doumer",
        _type: "address",
      },
    },
  ],
  query: "2 rue Paul Doumer 77000 Melun",
};

/** q=77000&type=municipality&postcode=77000 */
export const MUNICIPALITY_MELUN_RESPONSE = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [2.655743, 48.541332] },
      properties: {
        label: "Melun",
        score: 0.86199,
        id: "77288",
        banId: "a7abd61a-3bdd-4930-97cd-79b86a842108",
        type: "municipality",
        name: "Melun",
        postcode: "77000",
        citycode: "77288",
        x: 674587.84,
        y: 6826844.25,
        population: 45995,
        city: "Melun",
        context: "77, Seine-et-Marne, Île-de-France",
        importance: 0.48189,
        depcode: "77",
        municipality: "Melun",
        _type: "address",
      },
    },
  ],
  query: "77000",
};

/** q=77240&type=municipality&postcode=77240 */
export const MUNICIPALITY_CESSON_RESPONSE = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [2.597355, 48.562965] },
      properties: {
        label: "Cesson",
        score: 0.8555781818181817,
        id: "77067",
        banId: "5ddfd14e-0b04-4285-ac7d-f892351a17dd",
        type: "municipality",
        name: "Cesson",
        postcode: "77240",
        citycode: "77067",
        x: 670290.09,
        y: 6829269.46,
        population: 11222,
        city: "Cesson",
        context: "77, Seine-et-Marne, Île-de-France",
        importance: 0.41136,
        depcode: "77",
        municipality: "Cesson",
        _type: "address",
      },
    },
  ],
  query: "77240",
};

/** q=Mairie Melun&postcode=77000 : résultat de score insuffisant (< 0,4). */
export const LOW_SCORE_RESPONSE = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [2.653304, 48.531157] },
      properties: {
        label: "Rue de Dammarie 77000 Melun",
        score: 0.39782983471074385,
        id: "77288_0400",
        banId: "4389bad1-440f-4ece-a284-f16708a8bf70",
        name: "Rue de Dammarie",
        postcode: "77000",
        citycode: "77288",
        x: 674402.83,
        y: 6825713.94,
        city: "Melun",
        context: "77, Seine-et-Marne, Île-de-France",
        type: "street",
        importance: 0.69431,
        depcode: "77",
        street: "Rue de Dammarie",
        _type: "address",
      },
    },
  ],
  query: "Mairie Melun",
};

export const EMPTY_RESPONSE = { type: "FeatureCollection", features: [], query: "residence les pins bat B 77240" };

/** Erreur réelle renvoyée pour un `q` trop court (HTTP 400). */
export const BAD_QUERY_RESPONSE = {
  code: 400,
  message: "Failed parsing query",
  detail: ["q: must contain between 3 and 200 chars and start with a number or a letter"],
};
