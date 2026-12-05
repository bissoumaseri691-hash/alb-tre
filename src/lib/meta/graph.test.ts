import { NonRetriableError } from "inngest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { __resetEnvForTests } from "@/lib/env";
import {
  createFakeMetaGraphClient,
  createMetaGraphClient,
  DEFAULT_META_GRAPH_VERSION,
  MetaGraphError,
  MetaPermissionError,
  type MetaLead,
} from "./graph";
import { computeAppSecretProof } from "./signature";

const TOKEN = "EAAGm0PX4ZCpsBAJETONSECRETDEPAGE1234567890";
const APP_SECRET = "app-secret-graph-0123456789";
const LEAD_ID = "12345678901234567";

const LEAD_JSON = {
  id: LEAD_ID,
  created_time: "2026-11-09T08:49:14+0000",
  ad_id: "120211234567890123",
  adset_id: "120211234567890120",
  campaign_id: "120211234567890100",
  form_id: "987654321098765",
  is_organic: false,
  platform: "fb",
  field_data: [
    { name: "full_name", values: ["Hélène Martin"] },
    { name: "email", values: ["helene.martin@example.fr"] },
    { name: "surface", values: ["45 m2"] },
  ],
  custom_disclaimer_responses: [{ checkbox_key: "optional_1", is_checked: "1" }],
};

type FetchCall = { url: URL; init: RequestInit | undefined };

function stubFetch(status: number, body: unknown, calls: FetchCall[] = []): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: new URL(String(input)), init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

async function catchError(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (error) {
    return error as Error;
  }
  throw new Error("une erreur était attendue");
}

afterEach(() => {
  vi.unstubAllEnvs();
  __resetEnvForTests();
});

describe("createMetaGraphClient.fetchLead", () => {
  it("lit le lead (GET /{version}/{leadgen_id}?fields=…) et valide la réponse", async () => {
    const calls: FetchCall[] = [];
    const client = createMetaGraphClient({
      fetch: stubFetch(200, LEAD_JSON, calls),
      accessToken: TOKEN,
      appSecret: APP_SECRET,
      version: "v27.0",
    });
    const lead = await client.fetchLead(LEAD_ID);

    expect(lead).toEqual(LEAD_JSON);
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0];
    expect(url.origin).toBe("https://graph.facebook.com");
    expect(url.pathname).toBe(`/v27.0/${LEAD_ID}`);
    expect(url.searchParams.get("fields")?.split(",")).toEqual([
      "id",
      "created_time",
      "field_data",
      "ad_id",
      "adset_id",
      "campaign_id",
      "form_id",
      "is_organic",
      "platform",
      "custom_disclaimer_responses",
    ]);
    expect(url.searchParams.get("access_token")).toBe(TOKEN);
    expect(url.searchParams.get("appsecret_proof")).toBe(computeAppSecretProof(TOKEN, APP_SECRET));
    expect(init?.method).toBe("GET");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("utilise META_GRAPH_VERSION puis la version par défaut, et le jeton de l'environnement", async () => {
    vi.stubEnv("META_PAGE_ACCESS_TOKEN", TOKEN);
    vi.stubEnv("META_APP_SECRET", "");
    vi.stubEnv("META_GRAPH_VERSION", "");
    __resetEnvForTests();
    const calls: FetchCall[] = [];
    await createMetaGraphClient({ fetch: stubFetch(200, LEAD_JSON, calls), version: undefined }).fetchLead(LEAD_ID);
    // META_GRAPH_VERSION vide => version par défaut.
    expect(DEFAULT_META_GRAPH_VERSION).toBe("v27.0");
    expect(calls[0].url.pathname).toBe(`/v27.0/${LEAD_ID}`);

    vi.stubEnv("META_GRAPH_VERSION", "v26.0");
    __resetEnvForTests();
    await createMetaGraphClient({ fetch: stubFetch(200, LEAD_JSON, calls) }).fetchLead(LEAD_ID);
    expect(calls[1].url.pathname).toBe(`/v26.0/${LEAD_ID}`);
    expect(calls[1].url.searchParams.get("access_token")).toBe(TOKEN);
    expect(calls[1].url.searchParams.has("appsecret_proof")).toBe(false);
  });

  it("accepte des champs facultatifs absents ou nuls et des valeurs non textuelles", async () => {
    const client = createMetaGraphClient({
      fetch: stubFetch(200, {
        id: LEAD_ID,
        created_time: "2026-11-09T08:49:14+0000",
        field_data: [{ name: "surface", values: [45] }, { name: "vide", values: null }],
        ad_id: null,
        is_organic: 1,
      }),
      accessToken: TOKEN,
      appSecret: null,
    });
    expect(await client.fetchLead(LEAD_ID)).toEqual({
      id: LEAD_ID,
      created_time: "2026-11-09T08:49:14+0000",
      field_data: [
        { name: "surface", values: ["45"] },
        { name: "vide", values: [] },
      ],
      is_organic: true,
    });
  });

  it("erreur 190 (jeton expiré) => MetaPermissionError non rejouable, sans le jeton", async () => {
    const client = createMetaGraphClient({
      fetch: stubFetch(400, {
        error: {
          message: `Error validating access token: Session has expired. Token ${TOKEN} is invalid.`,
          type: "OAuthException",
          code: 190,
          error_subcode: 463,
          fbtrace_id: "AbCdEf123",
        },
      }),
      accessToken: TOKEN,
      appSecret: APP_SECRET,
    });
    const error = await catchError(client.fetchLead(LEAD_ID));
    expect(error).toBeInstanceOf(MetaPermissionError);
    expect(error).toBeInstanceOf(NonRetriableError);
    const e = error as MetaPermissionError;
    expect(e.code).toBe(190);
    expect(e.subcode).toBe(463);
    expect(e.fbtraceId).toBe("AbCdEf123");
    expect(e.message).toContain("code 190");
    expect(e.message).not.toContain(TOKEN);
    expect(e.message).not.toContain(APP_SECRET);
    expect(e.message).not.toContain("access_token");
    expect(JSON.stringify({ ...e, stack: e.stack })).not.toContain(TOKEN);
  });

  it.each([
    [403, 200, "Permissions error"],
    [400, 10, "Application does not have permission for this action"],
    [400, 100, "Unsupported get request. Object does not exist, cannot be loaded due to missing permissions"],
  ])("HTTP %i code %i => MetaPermissionError", async (status, code, message) => {
    const client = createMetaGraphClient({
      fetch: stubFetch(status, { error: { message, type: "OAuthException", code } }),
      accessToken: TOKEN,
      appSecret: null,
    });
    await expect(client.fetchLead(LEAD_ID)).rejects.toBeInstanceOf(MetaPermissionError);
  });

  it("HTTP 500 => erreur ordinaire rejouable (pas MetaPermissionError)", async () => {
    const client = createMetaGraphClient({
      fetch: stubFetch(500, { error: { message: "An unexpected error has occurred.", type: "OAuthException", code: 2, is_transient: true } }),
      accessToken: TOKEN,
      appSecret: null,
    });
    const error = await catchError(client.fetchLead(LEAD_ID));
    expect(error).toBeInstanceOf(MetaGraphError);
    expect(error).not.toBeInstanceOf(MetaPermissionError);
    expect(error).not.toBeInstanceOf(NonRetriableError);
    expect(error.message).not.toContain(TOKEN);
  });

  it("HTTP 502 sans corps JSON => erreur rejouable", async () => {
    const client = createMetaGraphClient({ fetch: stubFetch(502, "<html>Bad gateway</html>"), accessToken: TOKEN, appSecret: null });
    const error = await catchError(client.fetchLead(LEAD_ID));
    expect(error).toBeInstanceOf(MetaGraphError);
    expect((error as MetaGraphError).httpStatus).toBe(502);
  });

  it("limitation de débit (code 4 / 17 / 80001, même typée OAuthException) => rejouable", async () => {
    for (const code of [4, 17, 80001]) {
      const client = createMetaGraphClient({
        fetch: stubFetch(400, { error: { message: "Application request limit reached", type: "OAuthException", code } }),
        accessToken: TOKEN,
        appSecret: null,
      });
      const error = await catchError(client.fetchLead(LEAD_ID));
      expect(error).toBeInstanceOf(MetaGraphError);
    }
  });

  it("erreur réseau ou délai dépassé => rejouable, sans l'URL ni le jeton dans le message", async () => {
    const failing = (async (input: RequestInfo | URL) => {
      throw new TypeError(`fetch failed for ${String(input)}`);
    }) as typeof fetch;
    const error = await catchError(createMetaGraphClient({ fetch: failing, accessToken: TOKEN, appSecret: null }).fetchLead(LEAD_ID));
    expect(error).toBeInstanceOf(MetaGraphError);
    expect(error.message).not.toContain(TOKEN);
    expect(error.message).not.toContain("graph.facebook.com");
    expect(error.cause).toBeUndefined();

    const hanging = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      })) as typeof fetch;
    const timeout = await catchError(
      createMetaGraphClient({ fetch: hanging, accessToken: TOKEN, appSecret: null, timeoutMs: 20 }).fetchLead(LEAD_ID),
    );
    expect(timeout).toBeInstanceOf(MetaGraphError);
    expect(timeout.message).toMatch(/délai/);
  });

  it("réponse 200 au format inattendu => erreur, sans données du lead dans le message", async () => {
    const client = createMetaGraphClient({
      fetch: stubFetch(200, { id: LEAD_ID, field_data: [{ name: "email", values: ["x@example.fr"] }] }),
      accessToken: TOKEN,
      appSecret: null,
    });
    const error = await catchError(client.fetchLead(LEAD_ID));
    expect(error).toBeInstanceOf(MetaGraphError);
    expect(error.message).not.toContain("x@example.fr");
  });

  it("refuse une version de l'API Graph mal formée sans appel réseau", async () => {
    const calls: FetchCall[] = [];
    const client = createMetaGraphClient({ fetch: stubFetch(200, LEAD_JSON, calls), accessToken: TOKEN, appSecret: null, version: "27" });
    await expect(client.fetchLead(LEAD_ID)).rejects.toBeInstanceOf(MetaPermissionError);
    expect(calls).toHaveLength(0);
  });

  it("refuse un identifiant de lead non numérique sans appel réseau", async () => {
    const calls: FetchCall[] = [];
    const client = createMetaGraphClient({ fetch: stubFetch(200, LEAD_JSON, calls), accessToken: TOKEN, appSecret: null });
    await expect(client.fetchLead("123/../me")).rejects.toBeInstanceOf(MetaPermissionError);
    await expect(client.fetchLead("")).rejects.toBeInstanceOf(MetaPermissionError);
    expect(calls).toHaveLength(0);
  });

  it("jeton absent de l'environnement => erreur explicite nommant la variable, sans appel réseau", async () => {
    vi.stubEnv("META_PAGE_ACCESS_TOKEN", "");
    __resetEnvForTests();
    const calls: FetchCall[] = [];
    const client = createMetaGraphClient({ fetch: stubFetch(200, LEAD_JSON, calls), appSecret: null });
    await expect(client.fetchLead(LEAD_ID)).rejects.toThrow(/META_PAGE_ACCESS_TOKEN/);
    expect(calls).toHaveLength(0);
  });
});

describe("createFakeMetaGraphClient", () => {
  it("renvoie une copie des leads connus et enregistre les appels", async () => {
    const lead: MetaLead = { id: "1", created_time: "2026-11-09T08:49:14+0000", field_data: [] };
    const fake = createFakeMetaGraphClient({ "1": lead });
    const got = await fake.fetchLead("1");
    expect(got).toEqual(lead);
    expect(got).not.toBe(lead);
    await expect(fake.fetchLead("2")).rejects.toBeInstanceOf(MetaPermissionError);
    expect(fake.calls).toEqual(["1", "2"]);
  });
});
