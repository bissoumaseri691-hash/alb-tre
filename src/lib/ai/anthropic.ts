import "server-only";
import Anthropic, { APIConnectionError, APIError } from "@anthropic-ai/sdk";
import type { MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/messages";
import { z } from "zod";
import { requireEnv } from "@/lib/env";
import { checkStructuredOutputSchema, toStrictOutputSchema } from "./json-schema";
import type { LlmClient, LlmRequest, LlmResponse } from "./types";

/**
 * Client Claude (SDK officiel @anthropic-ai/sdk).
 *
 * Sortie JSON garantie par les « sorties structurées » (GA, sans en-tête bêta) :
 * `output_config.format = { type: "json_schema", schema }`. La réponse JSON arrive dans un
 * bloc `text`. Le recours à un outil forcé (`tool_choice`) n'est pas utilisé : il est refusé
 * par claude-sonnet-5-5 (vérifié sur platform.claude.com, novembre 2026).
 *
 * Erreurs : 429 / 5xx / réseau sont levées telles quelles (classes du SDK) pour qu'Inngest
 * rejoue l'étape. Par défaut le SDK ne fait AUCUNE reprise interne (`maxRetries: 0`) : une
 * seule autorité de reprise (Inngest), et chaque tentative est visible dans `agent_runs`.
 */

export type AnthropicLlmClientOptions = {
  /** Clé API ; par défaut la variable d'environnement ANTHROPIC_API_KEY. */
  apiKey?: string;
  /** Implémentation de fetch (tests : aucun appel réseau). */
  fetch?: typeof fetch;
  /** Reprises internes du SDK. Défaut : 0 (Inngest gère les reprises). */
  maxRetries?: number;
  /** Délai maximal d'une requête (ms). Défaut : 120 000. */
  timeoutMs?: number;
  /** URL de base (tests ou passerelle). */
  baseURL?: string;
};

const DEFAULT_TIMEOUT_MS = 120_000;

/** Réponse de l'API Messages : seuls les champs utilisés sont validés. */
const MessageResponseSchema = z.object({
  model: z.string().min(1),
  stop_reason: z.string().nullable().optional(),
  content: z.array(z.looseObject({ type: z.string(), text: z.string().optional() })),
  usage: z.looseObject({
    input_tokens: z.number().int().nonnegative(),
    output_tokens: z.number().int().nonnegative(),
    cache_creation_input_tokens: z.number().int().nonnegative().nullable().optional(),
    cache_read_input_tokens: z.number().int().nonnegative().nullable().optional(),
  }),
});

/** Construit les paramètres de la requête Messages (exporté pour les tests). */
export function buildAnthropicParams(req: LlmRequest): MessageCreateParamsNonStreaming {
  const schema = toStrictOutputSchema(req.jsonSchema);
  const complexity = checkStructuredOutputSchema(schema);
  if (complexity.problems.length > 0) {
    throw new Error(`Schéma de sortie IA trop complexe : ${complexity.problems.join(" ")}`);
  }
  return {
    model: req.model,
    max_tokens: req.maxTokens,
    system: req.system,
    messages: [{ role: "user", content: req.userContent }],
    output_config: {
      format: { type: "json_schema", schema },
      ...(req.effort ? { effort: req.effort } : {}),
    },
  };
}

/** Convertit la réponse brute de l'API en `LlmResponse` (exporté pour les tests). */
export function mapAnthropicMessage(raw: unknown): LlmResponse {
  const parsed = MessageResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Réponse de l'API Claude inattendue : ${parsed.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join(".")} ${i.message}`)
        .join("; ")}`,
    );
  }
  const message = parsed.data;
  // Les blocs de réflexion (`thinking`) sont ignorés : seul le texte porte le JSON.
  const text = message.content
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text as string)
    .join("");
  const usage = message.usage;
  return {
    text,
    model: message.model,
    // Jetons lus/écrits en cache comptés au tarif de base (aucune mise en cache n'est demandée aujourd'hui).
    inputTokens:
      usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
    outputTokens: usage.output_tokens,
    stopReason: message.stop_reason ?? null,
  };
}

/**
 * Indique si une erreur du client IA est transitoire (à rejouer) : réseau, délai dépassé,
 * 408, 409, 429, 5xx (dont 529 « surchargé »). Les fonctions Inngest peuvent convertir les
 * autres erreurs (400 schéma invalide, 401 clé révoquée…) en `NonRetriableError`.
 */
export function isRetryableLlmError(err: unknown): boolean {
  if (err instanceof APIConnectionError) return true;
  if (err instanceof APIError) {
    const status = err.status;
    if (typeof status !== "number") return true;
    return status === 408 || status === 409 || status === 429 || status >= 500;
  }
  return false;
}

export function createAnthropicLlmClient(opts: AnthropicLlmClientOptions = {}): LlmClient {
  const client = new Anthropic({
    apiKey: opts.apiKey ?? requireEnv("ANTHROPIC_API_KEY"),
    maxRetries: opts.maxRetries ?? 0,
    timeout: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    ...(opts.baseURL ? { baseURL: opts.baseURL } : {}),
  });

  return {
    async complete(req: LlmRequest): Promise<LlmResponse> {
      const message = await client.messages.create(buildAnthropicParams(req));
      return mapAnthropicMessage(message);
    },
  };
}
