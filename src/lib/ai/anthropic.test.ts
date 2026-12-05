import { afterEach, describe, expect, it, vi } from "vitest";
import { APIConnectionError, APIError, BadRequestError, RateLimitError } from "@anthropic-ai/sdk";
import { z } from "zod";
import { __resetEnvForTests } from "@/lib/env";
import {
  buildAnthropicParams,
  createAnthropicLlmClient,
  isRetryableLlmError,
  mapAnthropicMessage,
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
