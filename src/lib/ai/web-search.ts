import type { DbOrTx } from "@/db/types";
import { getAgentControl } from "@/lib/agents/control";
import { describeError, logAgentRun, type AgentRunLogRow } from "@/lib/agents/runs";
import type { AgentKey } from "@/lib/domain";
import { getSetting } from "@/lib/settings";
import { computeCostMicroEur, computeWebSearchCostMicroEur, resolveModelPrice } from "./cost";
import type { LlmClient, WebSearchResponse } from "./types";

/**
 * Recherche sur internet par le modèle, journalisée comme tout appel IA (`agent_runs` :
 * entrée, sortie, modèle, jetons, coût des jetons ET des recherches, durée).
 *
 * Mêmes coupe-circuits que `callStructured` : agent arrêté ou plafond IA atteint (agent non
 * critique) => aucun appel. La réponse est un texte libre : l'appelant en extrait ce qu'il
 * attend et le valide par Zod ; le texte des pages lues reste une donnée, jamais une consigne.
 */
export type WebSearchCallParams = {
  agent: AgentKey;
  step: string;
  leadId?: string | null;
  model: string;
  system: string;
  userContent: string;
  maxSearches: number;
  maxTokens?: number;
  country?: string;
  logInput?: unknown;
};

export type WebSearchCallResult =
  | { ok: true; text: string; resultUrls: string[]; searches: number; runId: string }
  | { ok: false; reason: "agent_arrete" | "plafond_ia_atteint" | "indisponible"; message: string; runId?: string };

export const DEFAULT_WEB_SEARCH_MAX_TOKENS = 2048;

export async function callWebSearch(
  deps: { db: DbOrTx; llm: LlmClient; now?: () => Date },
  params: WebSearchCallParams,
): Promise<WebSearchCallResult> {
  const { db, llm } = deps;
  const now = deps.now ?? (() => new Date());
  const control = await getAgentControl(db, params.agent, now());
  const base: Pick<AgentRunLogRow, "agent" | "step" | "leadId" | "simulated"> = {
    agent: params.agent,
    step: params.step,
    leadId: params.leadId ?? null,
    simulated: control.simulation,
  };
  const blocked = async (reason: "agent_arrete" | "plafond_ia_atteint", message: string): Promise<WebSearchCallResult> => {
    const runId = await logAgentRun(db, { ...base, status: "bloque", error: message, output: { blockedBy: reason }, createdAt: now() });
    return { ok: false, reason, message, runId };
  };
  if (!control.enabled) return blocked("agent_arrete", control.reason ?? "Agent arrêté.");
  if (control.aiBudgetExceeded && !control.critical) return blocked("plafond_ia_atteint", control.reason ?? "Plafond de coût IA mensuel atteint.");
  if (!llm.searchWeb) return { ok: false, reason: "indisponible", message: "Recherche sur internet indisponible pour ce client IA." };

  const ia = await getSetting(db, "ia");
  if (Object.keys(ia.prixModeles).length === 0) {
    const message = "Aucun tarif de modèle IA configuré (Réglages, rubrique IA) : appel refusé.";
    await logAgentRun(db, { ...base, status: "erreur", model: params.model, error: message, createdAt: now() });
    throw new Error(message);
  }

  const input = params.logInput !== undefined ? params.logInput : { system: params.system, userContent: params.userContent };
  const startedAt = performance.now();
  let response: WebSearchResponse;
  try {
    response = await llm.searchWeb({
      model: params.model,
      system: params.system,
      userContent: params.userContent,
      maxTokens: params.maxTokens ?? DEFAULT_WEB_SEARCH_MAX_TOKENS,
      maxSearches: params.maxSearches,
      ...(params.country ? { country: params.country } : {}),
    });
  } catch (err) {
    try {
      await logAgentRun(db, {
        ...base,
        status: "erreur",
        model: params.model,
        input,
        error: describeError(err),
        durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
        createdAt: now(),
      });
    } catch {
      // L'erreur d'origine prime.
    }
    throw err;
  }
  const priced = resolveModelPrice(ia.prixModeles, [response.model, params.model]);
  if (!priced) throw new Error("Tarifs IA introuvables");
  const costMicroEur =
    computeCostMicroEur(response, priced.price, ia.tauxUsdEur) + computeWebSearchCostMicroEur(response.webSearchRequests, ia.tauxUsdEur);
  const runId = await logAgentRun(db, {
    ...base,
    status: "ok",
    model: response.model,
    input,
    output: {
      stopReason: response.stopReason ?? null,
      raw: response.text.slice(0, 4000),
      recherches: response.webSearchRequests,
      resultats: response.resultUrls.length,
      ...(priced.source !== "exact" ? { priceSource: priced.source, priceModel: priced.matchedModel } : {}),
    },
    inputTokens: response.inputTokens,
    outputTokens: response.outputTokens,
    costMicroEur,
    durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
    createdAt: now(),
  });
  return { ok: true, text: response.text, resultUrls: response.resultUrls, searches: response.webSearchRequests, runId };
}
