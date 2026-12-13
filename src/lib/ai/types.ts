import type { z } from "zod";
import type { AgentKey } from "@/lib/domain";

/**
 * Niveau d'effort (réflexion) demandé au modèle. Absent = valeur par défaut du modèle.
 * Pour du tri ou de l'extraction simple, « low » suffit généralement et coûte moins cher.
 */
export type LlmEffort = "low" | "medium" | "high";

/** Requête à un modèle : un prompt système, un message utilisateur, une sortie JSON imposée. */
export type LlmRequest = {
  model: string;
  system: string;
  userContent: string;
  maxTokens: number;
  /** Schéma JSON (dérivé du schéma Zod) que la sortie doit respecter. */
  jsonSchema: Record<string, unknown>;
  effort?: LlmEffort;
};

export type LlmResponse = {
  /** Texte brut renvoyé par le modèle (JSON attendu). */
  text: string;
  /** Modèle effectivement utilisé (renvoyé par l'API). */
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** Raison d'arrêt renvoyée par le fournisseur (`end_turn`, `max_tokens`, `refusal`…), si connue. */
  stopReason?: string | null;
};

/**
 * Recherche sur internet par le modèle (outil serveur « web_search » de l'API Claude). La
 * réponse est un texte libre (pas de sortie JSON imposée : la documentation ne garantit pas
 * leur compatibilité, les citations de la recherche étant toujours actives) ; l'appelant le
 * valide par Zod.
 */
export type WebSearchRequest = {
  model: string;
  system: string;
  userContent: string;
  maxTokens: number;
  /** Nombre maximal de recherches dans la requête (coût : voir `WEB_SEARCH_USD_PER_1000`). */
  maxSearches: number;
  /** Pays des résultats (code ISO à deux lettres), ex. « FR ». */
  country?: string;
};

export type WebSearchResponse = LlmResponse & {
  /** Recherches effectivement faites (facturées). */
  webSearchRequests: number;
  /** Adresses des résultats de recherche renvoyés au modèle, dans l'ordre. */
  resultUrls: string[];
};

/**
 * Client de modèle de langage. Les erreurs transitoires (429, 5xx, réseau) sont LEVÉES,
 * jamais avalées : Inngest rejoue l'étape avec un délai croissant.
 */
export interface LlmClient {
  complete(req: LlmRequest): Promise<LlmResponse>;
  /** Recherche sur internet ; absente d'un client qui ne la propose pas. */
  searchWeb?(req: WebSearchRequest): Promise<WebSearchResponse>;
}

export type StructuredCallParams<T> = {
  agent: AgentKey;
  /** Étape journalisée dans `agent_runs.step` (ex. `extraction`). */
  step: string;
  leadId?: string | null;
  model: string;
  system: string;
  userContent: string;
  /** Schéma Zod de la sortie attendue (objet). Aucun champ de prix ni d'action. */
  schema: z.ZodType<T>;
  /** Défaut : 4096 (la réflexion du modèle compte dans ce budget). */
  maxTokens?: number;
  /** Entrée à journaliser à la place de `{ system, userContent }` (ex. version minimisée). */
  logInput?: unknown;
  effort?: LlmEffort;
};

export type StructuredFailureReason = "sortie_invalide" | "plafond_ia_atteint" | "agent_arrete";

export type StructuredCallResult<T> =
  | { ok: true; data: T; runId: string; attempts: number }
  | { ok: false; reason: StructuredFailureReason; message: string; runId?: string };
