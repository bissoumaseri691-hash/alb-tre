import { afterEach, describe, expect, it, vi } from "vitest";
import { APIConnectionError, APIError, BadRequestError, RateLimitError } from "@anthropic-ai/sdk";
import { z } from "zod";
import { __resetEnvForTests } from "@/lib/env";
import {
  buildAnthropicParams,
  buildWebSearchParams,
  createAnthropicLlmClient,
  isRetryableLlmError,
  mapAnthropicMessage,
  mapWebSearchMessage,
} from "./anthropic";
import { zodToJsonSchema } from "./json-schema";
import type { LlmRequest } from "./types";

type RecordedCall = { url: string; method: string; headers: Headers; body: Record<string, unknown> };

/** fetch simulé : enregistre les requêtes et renvoie les réponses prévues (aucun réseau). */
function stubFetch(responder: (call: RecordedCall) => Response) {
  const calls: RecordedCall[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const call: RecordedCall = {
      url,
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
    };
    calls.push(call);
    return responder(call);
  }) as typeof fetch;
  return { fn, calls };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "request-id": "req_test_123" },
  });
}

const Schema = z.object({
  service: z.enum(["fin_de_bail", "canape"]).nullable(),
  surfaceM2: z.int().min(1).nullable(),
});

const request: LlmRequest = {
  model: "claude-haiku-5-5",
  system: "Tu extrais les champs d'une demande de nettoyage.",
  userContent: "<donnees_non_fiables source=\"demande\">Fin de bail 45 m²</donnees_non_fiables>",
  maxTokens: 4096,
  jsonSchema: zodToJsonSchema(Schema),
  effort: "low",
};

const okMessage = {
  id: "msg_01",
  type: "message",
  role: "assistant",
  model: "claude-haiku-5-5",
  content: [
    { type: "thinking", thinking: "", signature: "sig" },
    { type: "text", text: '{"service":"fin_de_bail",' },
    { type: "text", text: '"surfaceM2":45}' },
  ],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: {
    input_tokens: 120,
    output_tokens: 45,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: null,
    server_tool_use: null,
    service_tier: "standard",
  },
};

afterEach(() => {
  vi.unstubAllEnvs();
  __resetEnvForTests();
});

describe("createAnthropicLlmClient — requête Messages avec sortie structurée", () => {
  it("envoie output_config.format json_schema strict et mappe la réponse vers LlmResponse", async () => {
    const { fn, calls } = stubFetch(() => jsonResponse(200, okMessage));
    const llm = createAnthropicLlmClient({ apiKey: "cle-de-test", fetch: fn });

    const res = await llm.complete(request);

    expect(res).toEqual({
      text: '{"service":"fin_de_bail","surfaceM2":45}',
      model: "claude-haiku-5-5",
      inputTokens: 120,
      outputTokens: 45,
      stopReason: "end_turn",
    });

    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call.method).toBe("POST");
    expect(call.url).toMatch(/\/v1\/messages$/);
    // Le SDK 1.x transmet la clé en « Authorization: Bearer » (ou x-api-key selon la version).
    expect(call.headers.get("x-api-key") ?? call.headers.get("authorization")).toContain("cle-de-test");
    expect(call.headers.get("anthropic-version")).toBeTruthy();
    expect(call.body.model).toBe("claude-haiku-5-5");
    expect(call.body.max_tokens).toBe(4096);
    expect(call.body.system).toBe(request.system);
    expect(call.body.messages).toEqual([{ role: "user", content: request.userContent }]);
    expect(call.body).not.toHaveProperty("tool_choice");
    expect(call.body).not.toHaveProperty("temperature");

    const outputConfig = call.body.output_config as { effort?: string; format: { type: string; schema: Record<string, unknown> } };
    expect(outputConfig.effort).toBe("low");
    expect(outputConfig.format.type).toBe("json_schema");
    const schema = outputConfig.format.schema;
    expect(schema.type).toBe("object");
    expect(schema.additionalProperties).toBe(false);
    const props = schema.properties as Record<string, { anyOf: Array<Record<string, unknown>> }>;
    expect(props.service.anyOf[0].enum).toEqual(["fin_de_bail", "canape"]);
    expect(props.surfaceM2.anyOf[0]).not.toHaveProperty("minimum");
  });

  it("n'envoie pas d'effort quand il n'est pas demandé", async () => {
    const { fn, calls } = stubFetch(() => jsonResponse(200, okMessage));
    const llm = createAnthropicLlmClient({ apiKey: "cle-de-test", fetch: fn });
    await llm.complete({ ...request, effort: undefined });
    expect(calls[0].body.output_config).not.toHaveProperty("effort");
  });

  it("additionne les jetons de cache aux jetons d'entrée et garde la raison d'arrêt", () => {
    const res = mapAnthropicMessage({
      ...okMessage,
      stop_reason: "max_tokens",
      content: [{ type: "text", text: '{"service":' }],
      usage: { input_tokens: 10, output_tokens: 4096, cache_creation_input_tokens: 5, cache_read_input_tokens: 2 },
    });
    expect(res.inputTokens).toBe(17);
    expect(res.outputTokens).toBe(4096);
    expect(res.stopReason).toBe("max_tokens");
    expect(res.text).toBe('{"service":');
  });

  it("refus du modèle (stop_reason refusal) : texte transmis tel quel, validé ensuite par Zod", () => {
    const res = mapAnthropicMessage({ ...okMessage, stop_reason: "refusal", content: [] });
    expect(res.text).toBe("");
    expect(res.stopReason).toBe("refusal");
  });

  it("rejette une réponse d'API mal formée", () => {
    expect(() => mapAnthropicMessage({ model: "x", content: "pas un tableau", usage: {} })).toThrow(/inattendue/);
  });

  it("lève les erreurs transitoires sans reprise interne (Inngest rejoue l'étape)", async () => {
    const overloaded = stubFetch(() =>
      jsonResponse(529, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }),
    );
    const llm529 = createAnthropicLlmClient({ apiKey: "cle-de-test", fetch: overloaded.fn });
    const err529 = await llm529.complete(request).catch((e: unknown) => e);
    expect(err529).toBeInstanceOf(APIError);
    expect((err529 as APIError).status).toBe(529);
    expect(isRetryableLlmError(err529)).toBe(true);
    expect(overloaded.calls).toHaveLength(1);

    const limited = stubFetch(() =>
      jsonResponse(429, { type: "error", error: { type: "rate_limit_error", message: "Rate limited" } }),
    );
    const err429 = await createAnthropicLlmClient({ apiKey: "cle-de-test", fetch: limited.fn })
      .complete(request)
      .catch((e: unknown) => e);
    expect(err429).toBeInstanceOf(RateLimitError);
    expect(isRetryableLlmError(err429)).toBe(true);
    expect(limited.calls).toHaveLength(1);
  });

  it("lève les erreurs réseau (APIConnectionError)", async () => {
    const failing = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    const err = await createAnthropicLlmClient({ apiKey: "cle-de-test", fetch: failing })
      .complete(request)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(APIConnectionError);
    expect(isRetryableLlmError(err)).toBe(true);
  });

  it("une erreur 400 n'est pas transitoire", async () => {
    const bad = stubFetch(() =>
      jsonResponse(400, { type: "error", error: { type: "invalid_request_error", message: "Schema is too complex" } }),
    );
    const err = await createAnthropicLlmClient({ apiKey: "cle-de-test", fetch: bad.fn })
      .complete(request)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestError);
    expect(isRetryableLlmError(err)).toBe(false);
    expect(isRetryableLlmError(new Error("autre"))).toBe(false);
  });

  it("refuse un schéma trop complexe avant tout appel", () => {
    const fields = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`c${i}`, z.string().optional()]));
    expect(() => buildAnthropicParams({ ...request, jsonSchema: zodToJsonSchema(z.object(fields)) })).toThrow(
      /trop complexe/,
    );
  });

  it("exige ANTHROPIC_API_KEY si aucune clé n'est fournie", () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    __resetEnvForTests();
    expect(() => createAnthropicLlmClient()).toThrow(/ANTHROPIC_API_KEY/);
  });
});

describe("recherche sur internet (outil web_search)", () => {
  const searchRequest = {
    model: "claude-haiku-5-5",
    system: "Trouve le site officiel.",
    userContent: "Boulangerie Exemple, Melun",
    maxTokens: 2048,
    maxSearches: 2,
    country: "FR",
  };
  const searchResult = (url: string) => ({ type: "web_search_result", url, title: "Titre", encrypted_content: "x", page_age: null });
  const message = (stop: string, content: unknown[], searches: number) => ({
    id: "msg_s",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 1000, output_tokens: 20, server_tool_use: { web_search_requests: searches } },
  });

  it("outil de base, nombre de recherches borné, pays ; aucune sortie JSON imposée", () => {
    const params = buildWebSearchParams(searchRequest);
    expect(params.tools).toEqual([{ type: "web_search_20250305", name: "web_search", max_uses: 2, user_location: { type: "approximate", country: "FR" } }]);
    expect(params).not.toHaveProperty("output_config");
    expect(params.messages).toEqual([{ role: "user", content: "Boulangerie Exemple, Melun" }]);
  });

  it("texte final, adresses des résultats et recherches comptées", () => {
    const mapped = mapWebSearchMessage(
      message(
        "end_turn",
        [
          { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "boulangerie exemple melun" } },
          { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [searchResult("https://www.boulangerie-exemple.fr/"), searchResult("https://www.pagesjaunes.fr/x")] },
          { type: "text", text: "https://www.boulangerie-exemple.fr", citations: [] },
        ],
        1,
      ),
    );
    expect(mapped).toMatchObject({ text: "https://www.boulangerie-exemple.fr", webSearchRequests: 1, inputTokens: 1000, outputTokens: 20 });
    expect(mapped.resultUrls).toEqual(["https://www.boulangerie-exemple.fr/", "https://www.pagesjaunes.fr/x"]);
  });

  it("pause de l'API : le message de l'assistant est renvoyé et la recherche reprend ; jetons et recherches additionnés", async () => {
    const paused = [
      { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "a" } },
      { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [searchResult("https://a.fr/")] },
    ];
    const { fn, calls } = stubFetch(() =>
      calls.length === 1
        ? jsonResponse(200, message("pause_turn", paused, 1))
        : jsonResponse(200, message("end_turn", [{ type: "text", text: "https://a.fr" }], 1)),
    );
    const client = createAnthropicLlmClient({ apiKey: "sk-test", fetch: fn });
    const res = await client.searchWeb!(searchRequest);
    expect(calls).toHaveLength(2);
    expect(calls[1].body.messages).toEqual([
      { role: "user", content: "Boulangerie Exemple, Melun" },
      { role: "assistant", content: paused },
    ]);
    expect(res).toMatchObject({ text: "https://a.fr", webSearchRequests: 2, inputTokens: 2000, outputTokens: 40, stopReason: "end_turn" });
  });
});
