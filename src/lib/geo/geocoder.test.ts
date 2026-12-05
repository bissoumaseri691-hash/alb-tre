import { describe, expect, it } from "vitest";
import {
  buildAddressSearch,
  buildMunicipalitySearch,
  cleanPostcode,
  createFakeGeocoder,
  createGeoplateformeGeocoder,
  GEOPLATEFORME_SEARCH_URL,
  GeocodingError,
  sanitizeQuery,
} from "@/lib/geo";
import {
  ADDRESS_MELUN_RESPONSE,
  BAD_QUERY_RESPONSE,
  EMPTY_RESPONSE,
  LOW_SCORE_RESPONSE,
  MUNICIPALITY_CESSON_RESPONSE,
  MUNICIPALITY_MELUN_RESPONSE,
} from "./fixtures";

type Reply = { status?: number; body?: unknown; rawBody?: string } | Error;

/** fetch simulé : répond dans l'ordre, mémorise les URL et options appelées. */
function stubFetch(replies: Reply[]) {
  const calls: Array<{ url: URL; init?: RequestInit }> = [];
  const impl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: new URL(String(input)), init });
    const reply = replies[calls.length - 1];
    if (!reply) throw new Error("Appel réseau inattendu");
    if (reply instanceof Error) throw reply;
    const body = reply.rawBody ?? JSON.stringify(reply.body ?? {});
    return new Response(body, { status: reply.status ?? 200, headers: { "content-type": "application/json" } });
  };
  return { fetch: impl as typeof fetch, calls };
}

describe("construction des requêtes", () => {
  it("adresse + code postal + ville, sans répétition", () => {
    expect(buildAddressSearch({ address: "2 rue Paul Doumer", postcode: "77000", city: "Melun" })?.params).toEqual({
      q: "2 rue Paul Doumer 77000 Melun",
      index: "address",
      limit: "1",
      autocomplete: "0",
    });
    expect(buildAddressSearch({ address: "2 rue Paul Doumer 77000 MELUN", postcode: "77 000", city: "Melun" })?.params.q).toBe(
      "2 rue Paul Doumer 77000 MELUN",
    );
    expect(buildAddressSearch({ address: "  ", postcode: "77000" })).toBeNull();
  });

  it("commune : code postal (filtre strict) et/ou ville, type=municipality", () => {
    expect(buildMunicipalitySearch({ postcode: "77000" })?.params).toEqual({
      q: "77000",
      index: "address",
      type: "municipality",
      limit: "1",
      postcode: "77000",
    });
    expect(buildMunicipalitySearch({ city: "Savigny-le-Temple" })?.params).toEqual({
      q: "Savigny-le-Temple",
      index: "address",
      type: "municipality",
      limit: "1",
    });
    expect(buildMunicipalitySearch({ postcode: "77", city: null })).toBeNull();
    expect(buildMunicipalitySearch({})).toBeNull();
  });

  it("q respecte les contraintes du service (3 à 200 caractères, commence par une lettre ou un chiffre)", () => {
    expect(sanitizeQuery("  -- 12 rue X")).toBe("12 rue X");
    expect(sanitizeQuery("ab")).toBeNull();
    expect(sanitizeQuery("«»")).toBeNull();
    const long = sanitizeQuery(`${"rue ".repeat(80)}fin`);
    expect(long!.length).toBeLessThanOrEqual(200);
    expect(long!.endsWith(" ")).toBe(false);
    expect(sanitizeQuery("Évry-Courcouronnes")).toBe("Évry-Courcouronnes");
  });

  it("cleanPostcode", () => {
    expect(cleanPostcode(" 77 000 ")).toBe("77000");
    expect(cleanPostcode("7700")).toBeNull();
    expect(cleanPostcode(null)).toBeNull();
  });
});

describe("createGeoplateformeGeocoder (fetch simulé, aucun réseau)", () => {
  it("adresse complète → point BAN [lng, lat] inversé en {lat, lng}", async () => {
    const stub = stubFetch([{ body: ADDRESS_MELUN_RESPONSE }]);
    const geocoder = createGeoplateformeGeocoder({ fetch: stub.fetch });
    const r = await geocoder.geocode({ address: "2 rue Paul Doumer", postcode: "77000", city: "Melun" });
    expect(r).toEqual({
      lat: 48.539221,
      lng: 2.661763,
      label: "2 Rue Paul Doumer 77000 Melun",
      postcode: "77000",
      city: "Melun",
      citycode: "77288",
      score: 0.96753,
      type: "housenumber",
    });
    expect(stub.calls).toHaveLength(1);
    const { url, init } = stub.calls[0];
    expect(`${url.origin}${url.pathname}`).toBe(GEOPLATEFORME_SEARCH_URL);
    expect(url.searchParams.get("q")).toBe("2 rue Paul Doumer 77000 Melun");
    expect(url.searchParams.get("autocomplete")).toBe("0");
    expect(url.searchParams.get("limit")).toBe("1");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("code postal seul → centre de la commune (type=municipality, filtre postcode)", async () => {
    const stub = stubFetch([{ body: MUNICIPALITY_MELUN_RESPONSE }]);
    const r = await createGeoplateformeGeocoder({ fetch: stub.fetch }).geocode({ postcode: "77000" });
    expect(r).toMatchObject({ lat: 48.541332, lng: 2.655743, citycode: "77288", city: "Melun", type: "municipality" });
    const url = stub.calls[0].url;
    expect(url.searchParams.get("type")).toBe("municipality");
    expect(url.searchParams.get("postcode")).toBe("77000");
    expect(url.searchParams.get("q")).toBe("77000");
    // Autocomplétion laissée par défaut : avec autocomplete=0, le score d'un code postal seul chute à ≈ 0,41.
    expect(url.searchParams.has("autocomplete")).toBe(false);
  });

  it("score insuffisant et rien d'autre à essayer → null", async () => {
    const stub = stubFetch([{ body: LOW_SCORE_RESPONSE }]);
    const r = await createGeoplateformeGeocoder({ fetch: stub.fetch }).geocode({ address: "Mairie Melun" });
    expect(r).toBeNull();
    expect(stub.calls).toHaveLength(1);
  });

  it("adresse introuvable → repli sur la commune du code postal", async () => {
    const stub = stubFetch([{ body: EMPTY_RESPONSE }, { body: MUNICIPALITY_CESSON_RESPONSE }]);
    const r = await createGeoplateformeGeocoder({ fetch: stub.fetch }).geocode({
      address: "résidence les Pins bât. B",
      postcode: "77240",
    });
    expect(r).toMatchObject({ city: "Cesson", citycode: "77067", type: "municipality" });
    expect(stub.calls[1].url.searchParams.get("type")).toBe("municipality");
  });

  it("score d'adresse insuffisant → repli sur la commune", async () => {
    const stub = stubFetch([{ body: LOW_SCORE_RESPONSE }, { body: MUNICIPALITY_MELUN_RESPONSE }]);
    const r = await createGeoplateformeGeocoder({ fetch: stub.fetch }).geocode({ address: "Mairie", postcode: "77000" });
    expect(r?.type).toBe("municipality");
  });

  it("minScore réglable", async () => {
    const stub = stubFetch([{ body: LOW_SCORE_RESPONSE }]);
    const r = await createGeoplateformeGeocoder({ fetch: stub.fetch, minScore: 0.3 }).geocode({ address: "Mairie Melun" });
    expect(r?.label).toBe("Rue de Dammarie 77000 Melun");
  });

  it("aucun résultat → null", async () => {
    const stub = stubFetch([{ body: EMPTY_RESPONSE }, { body: EMPTY_RESPONSE }]);
    expect(await createGeoplateformeGeocoder({ fetch: stub.fetch }).geocode({ address: "zzzz", postcode: "99999" })).toBeNull();
  });

  it("rien d'exploitable à chercher → null sans appel réseau", async () => {
    const stub = stubFetch([]);
    const geocoder = createGeoplateformeGeocoder({ fetch: stub.fetch });
    expect(await geocoder.geocode({})).toBeNull();
    expect(await geocoder.geocode({ address: " ", postcode: "", city: null })).toBeNull();
    expect(stub.calls).toHaveLength(0);
  });

  it("HTTP 400 (requête refusée par le service) → null", async () => {
    const stub = stubFetch([{ status: 400, body: BAD_QUERY_RESPONSE }]);
    expect(await createGeoplateformeGeocoder({ fetch: stub.fetch }).geocode({ city: "Melun" })).toBeNull();
  });

  it("HTTP 500 → erreur levée (Inngest rejoue l'étape)", async () => {
    const stub = stubFetch([{ status: 500, body: { message: "Internal" } }]);
    const err = await createGeoplateformeGeocoder({ fetch: stub.fetch })
      .geocode({ address: "2 rue Paul Doumer", postcode: "77000" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GeocodingError);
    expect((err as GeocodingError).status).toBe(500);
    // Jamais l'adresse (donnée personnelle) dans le message d'erreur.
    expect((err as Error).message).not.toContain("Paul Doumer");
  });

  it("HTTP 429 (limite de 50 requêtes/s) → erreur levée", async () => {
    const stub = stubFetch([{ status: 429, body: {} }]);
    await expect(createGeoplateformeGeocoder({ fetch: stub.fetch }).geocode({ postcode: "77000" })).rejects.toMatchObject({
      name: "GeocodingError",
      status: 429,
    });
  });

  it("erreur réseau → erreur levée avec la cause", async () => {
    const stub = stubFetch([new TypeError("fetch failed")]);
    const err = await createGeoplateformeGeocoder({ fetch: stub.fetch })
      .geocode({ postcode: "77000" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GeocodingError);
    expect((err as GeocodingError).cause).toBeInstanceOf(TypeError);
  });

  it("délai dépassé → erreur levée", async () => {
    const slowFetch = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      })) as unknown as typeof fetch;
    const err = await createGeoplateformeGeocoder({ fetch: slowFetch, timeoutMs: 20 })
      .geocode({ postcode: "77000" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GeocodingError);
    expect((err as Error).message).toContain("délai");
  });

  it("réponse au format inattendu → erreur levée (validation Zod)", async () => {
    const broken = structuredClone(ADDRESS_MELUN_RESPONSE) as { features: Array<{ geometry: { coordinates: unknown } }> };
    broken.features[0].geometry.coordinates = ["2.66", "48.53"];
    const stub = stubFetch([{ body: broken }]);
    await expect(createGeoplateformeGeocoder({ fetch: stub.fetch }).geocode({ address: "2 rue Paul Doumer" })).rejects.toBeInstanceOf(
      GeocodingError,
    );
  });

  it("réponse non JSON → erreur levée", async () => {
    const stub = stubFetch([{ rawBody: "<html>maintenance</html>" }]);
    await expect(createGeoplateformeGeocoder({ fetch: stub.fetch }).geocode({ postcode: "77000" })).rejects.toBeInstanceOf(
      GeocodingError,
    );
  });

  it("coordonnées hors bornes → erreur levée", async () => {
    const broken = structuredClone(MUNICIPALITY_MELUN_RESPONSE);
    broken.features[0].geometry.coordinates = [674587.84, 6826844.25]; // Lambert-93 au lieu de WGS84
    const stub = stubFetch([{ body: broken }]);
    await expect(createGeoplateformeGeocoder({ fetch: stub.fetch }).geocode({ postcode: "77000" })).rejects.toBeInstanceOf(
      GeocodingError,
    );
  });
});

describe("createFakeGeocoder", () => {
  it("renvoie la réponse calculée et mémorise les requêtes", async () => {
    const fake = createFakeGeocoder((q) =>
      q.postcode === "77000"
        ? { lat: 48.54, lng: 2.65, label: "Melun", postcode: "77000", city: "Melun", citycode: "77288", score: 0.9, type: "municipality" }
        : null,
    );
    expect(await fake.geocode({ postcode: "77000" })).toMatchObject({ citycode: "77288" });
    expect(await fake.geocode({ postcode: "13001" })).toBeNull();
    expect(fake.calls).toEqual([{ postcode: "77000" }, { postcode: "13001" }]);
  });
});
