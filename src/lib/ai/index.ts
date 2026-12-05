/**
 * Appels IA : client Claude, appel structuré validé par Zod, journal, coût et plafond.
 * Mode d'emploi : src/lib/ai/README.md.
 */
export type {
  LlmClient,
  LlmEffort,
  LlmRequest,
  LlmResponse,
  StructuredCallParams,
  StructuredCallResult,
  StructuredFailureReason,
} from "./types";
export {
  type AnthropicLlmClientOptions,
  buildAnthropicParams,
  createAnthropicLlmClient,
  isRetryableLlmError,
  mapAnthropicMessage,
} from "./anthropic";
export { createFakeLlmClient, estimateFakeTokens, type FakeLlmClient } from "./fake";
export {
  buildCorrectionNote,
  callStructured,
  DEFAULT_MAX_TOKENS,
  MAX_ATTEMPTS,
  MAX_RETRY_TOKENS,
  type OutputIssue,
  type StructuredCallDeps,
} from "./structured";
export {
  computeCostMicroEur,
  type ModelPrice,
  resolveModelPrice,
  type ResolvedModelPrice,
  type TokenUsage,
} from "./cost";
export { monthlyAiCostMicroEur } from "./monthly-cost";
export { monthBoundsInTimeZone } from "./month";
export {
  checkStructuredOutputSchema,
  type JsonSchema,
  normalizeEnumCase,
  STRUCTURED_OUTPUT_LIMITS,
  toStrictOutputSchema,
  zodToJsonSchema,
} from "./json-schema";
export { neutralizeUntrustedText, UNTRUSTED_DATA_RULE, UNTRUSTED_DATA_TAG, wrapUntrustedData } from "./prompt";
