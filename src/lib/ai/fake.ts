import type { LlmClient, LlmRequest, LlmResponse, WebSearchRequest, WebSearchResponse } from "./types";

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

export type FakeLlmClient = LlmClient & { calls: LlmRequest[]; searches: WebSearchRequest[] };

/** Réponse factice d'une recherche : texte final et adresses des résultats (1 recherche facturée). */
export type FakeSearchAnswer = { text: string; resultUrls?: string[]; searches?: number };

export function createFakeLlmClient(
  responses: Array<string | ((req: LlmRequest) => string)>,
  searchAnswers: Array<FakeSearchAnswer | ((req: WebSearchRequest) => FakeSearchAnswer)> = [],
): FakeLlmClient {
  const calls: LlmRequest[] = [];
  const searches: WebSearchRequest[] = [];
  let next = 0;
  let nextSearch = 0;
  return {
    calls,
    searches,
    async searchWeb(req: WebSearchRequest): Promise<WebSearchResponse> {
      searches.push(structuredClone(req));
      if (nextSearch >= searchAnswers.length) {
        throw new Error(`Client IA factice : aucune recherche prévue pour l'appel n° ${nextSearch + 1}`);
      }
      const answer = searchAnswers[nextSearch];
      nextSearch += 1;
      const a = typeof answer === "function" ? answer(req) : answer;
      return {
        text: a.text,
        model: req.model,
        inputTokens: estimateFakeTokens(req.system) + estimateFakeTokens(req.userContent),
        outputTokens: estimateFakeTokens(a.text),
        stopReason: "end_turn",
        webSearchRequests: a.searches ?? 1,
        resultUrls: a.resultUrls ?? [],
      };
    },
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
