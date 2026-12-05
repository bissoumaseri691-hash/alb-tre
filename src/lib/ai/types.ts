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
 * Client de modèle de langage. Les erreurs transitoires (429, 5xx, réseau) sont LEVÉES,
 * jamais avalées : Inngest rejoue l'étape avec un délai croissant.
 */
export interface LlmClient {
  complete(req: LlmRequest): Promise<LlmResponse>;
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
