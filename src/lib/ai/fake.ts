import type { LlmClient, LlmRequest, LlmResponse } from "./types";

/**
 * Client IA factice pour les tests (aucun appel réseau).
 *
 * Chaque appel consomme la réponse suivante de la liste : une chaîne (texte renvoyé) ou une
 * fonction recevant la requête (elle peut lever une erreur pour simuler une panne d'API).
 * Jetons : estimation déterministe (1 jeton pour 4 caractères, arrondi supérieur).
 */
export function estimateFakeTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export type FakeLlmClient = LlmClient & { calls: LlmRequest[] };

export function createFakeLlmClient(responses: Array<string | ((req: LlmRequest) => string)>): FakeLlmClient {
  const calls: LlmRequest[] = [];
  let next = 0;
  return {
    calls,
    async complete(req: LlmRequest): Promise<LlmResponse> {
      calls.push(structuredClone(req));
      if (next >= responses.length) {
        throw new Error(`Client IA factice : aucune réponse prévue pour l'appel n° ${next + 1}`);
      }
      const response = responses[next];
      next += 1;
      const text = typeof response === "function" ? response(req) : response;
      return {
        text,
        model: req.model,
        inputTokens: estimateFakeTokens(req.system) + estimateFakeTokens(req.userContent),
        outputTokens: estimateFakeTokens(text),
        stopReason: "end_turn",
      };
    },
  };
}
