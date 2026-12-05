import type { z } from "zod";
import type { DbOrTx } from "@/db/types";
import { getAgentControl } from "@/lib/agents/control";
import { describeError, logAgentRun, type AgentRunLogRow } from "@/lib/agents/runs";
import { getSetting } from "@/lib/settings";
import { computeCostMicroEur, resolveModelPrice } from "./cost";
import { normalizeEnumCase, zodToJsonSchema, type JsonSchema } from "./json-schema";
import { neutralizeUntrustedText } from "./prompt";
import type { LlmClient, LlmRequest, LlmResponse, StructuredCallParams, StructuredCallResult } from "./types";

/**
 * Appel IA structuré : la seule porte d'entrée vers un modèle dans la logique métier.
 *
 * 1. Coupe-circuits : agent arrêté -> `agent_arrete` ; plafond IA atteint et agent non
 *    critique -> `plafond_ia_atteint`. Aucun appel au modèle dans ces deux cas.
 * 2. Schéma JSON dérivé du schéma Zod (z.toJSONSchema) et imposé au modèle.
 * 3. Sortie analysée (JSON) puis validée par Zod. Invalide -> UN rejeu, avec une note de
 *    correction décrivant les écarts (sans jamais recopier le texte du client) ; encore
 *    invalide -> `sortie_invalide` (à signaler à un humain par l'appelant).
 * 4. Chaque tentative est journalisée dans `agent_runs` : entrée, sortie brute + résultat
 *    ou écarts, modèle, jetons, coût (micro-euros), durée, statut, simulation.
 *    Erreur d'API -> ligne `erreur` puis l'erreur est relevée (Inngest rejoue l'étape).
 */

export type StructuredCallDeps = { db: DbOrTx; llm: LlmClient; now?: () => Date };

/** La réflexion du modèle compte dans `max_tokens` : on laisse de la marge. */
export const DEFAULT_MAX_TOKENS = 4096;
/** Plafond quand une réponse a été tronquée (`max_tokens`) et qu'on la rejoue. */
export const MAX_RETRY_TOKENS = 16_000;
export const MAX_ATTEMPTS = 2;

export type OutputIssue = { path: string; problem: string };

type Validation<T> = { ok: true; data: T } | { ok: false; issues: OutputIssue[] };

const MAX_ISSUES = 10;

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Chemin d'un écart, réduit à des identifiants sûrs (aucun texte libre issu de la sortie). */
function formatPath(path: ReadonlyArray<PropertyKey>): string {
  if (path.length === 0) return "(racine)";
  return path
    .map((segment) => {
      if (typeof segment === "number") return `[${segment}]`;
      if (typeof segment === "string") return segment.replace(/[^A-Za-z0-9_]/g, "_").slice(0, 40) || "_";
      return "?";
    })
    .join(".")
    .replaceAll(".[", "[");
}

/**
 * Décrit un écart de validation avec des informations issues du SCHÉMA uniquement
 * (type attendu, valeurs permises, bornes), jamais avec la valeur reçue.
 */
function describeIssue(issue: z.core.$ZodIssue): OutputIssue {
  const path = formatPath(issue.path);
  switch (issue.code) {
    case "invalid_type":
      return { path, problem: `type attendu : ${issue.expected}` };
    case "invalid_value":
      return {
        path,
        problem: truncate(`valeur non autorisée ; valeurs permises : ${issue.values.map((v) => JSON.stringify(v)).join(", ")}`, 400),
      };
    case "too_big":
      return { path, problem: `valeur trop grande (maximum ${String(issue.maximum)})` };
    case "too_small":
      return { path, problem: `valeur trop petite (minimum ${String(issue.minimum)})` };
    case "invalid_format":
      return { path, problem: `format attendu : ${issue.format}` };
    case "not_multiple_of":
      return { path, problem: `doit être un multiple de ${String(issue.divisor)}` };
    case "unrecognized_keys":
      return {
        path,
        problem: truncate(
          `propriétés non prévues par le schéma, à supprimer : ${issue.keys.map((k) => formatPath([k])).join(", ")}`,
          400,
        ),
      };
    case "invalid_union":
      return { path, problem: "ne correspond à aucune des formes autorisées" };
    case "invalid_key":
    case "invalid_element":
      return { path, problem: "élément invalide" };
    case "custom":
      // Message écrit par le développeur dans le schéma ; neutralisé par prudence.
      return { path, problem: `contrainte non respectée : ${truncate(neutralizeUntrustedText(issue.message), 200)}` };
    default:
      return { path, problem: "valeur invalide" };
  }
}

async function validateOutput<T>(schema: z.ZodType<T>, jsonSchema: JsonSchema, text: string): Promise<Validation<T>> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return {
      ok: false,
      issues: [{ path: "(racine)", problem: text.trim() === "" ? "réponse vide" : "la réponse n'est pas un JSON valide" }],
    };
  }
  const result = await schema.safeParseAsync(normalizeEnumCase(json, jsonSchema));
  if (result.success) return { ok: true, data: result.data };
  return { ok: false, issues: result.error.issues.slice(0, MAX_ISSUES).map(describeIssue) };
}

/** Note ajoutée au message lors du rejeu : uniquement des écarts au schéma, aucun contenu client. */
export function buildCorrectionNote(issues: readonly OutputIssue[]): string {
  const lines = issues.slice(0, MAX_ISSUES).map((i) => `- ${i.path} : ${i.problem}`);
  return [
    "<note_correction_systeme>",
    "Ta réponse précédente a été rejetée : elle ne respecte pas le schéma JSON attendu.",
    ...lines,
    "Renvoie un objet JSON complet et conforme au schéma. Cette note provient du système, pas du client.",
    "</note_correction_systeme>",
  ].join("\n");
}

function summarizeIssues(issues: readonly OutputIssue[]): string {
  return truncate(issues.map((i) => `${i.path} : ${i.problem}`).join(" ; "), 1000);
}

function elapsedMs(startedAt: number): number {
  return Math.max(0, Math.round(performance.now() - startedAt));
}

export async function callStructured<T>(
  deps: StructuredCallDeps,
  params: StructuredCallParams<T>,
): Promise<StructuredCallResult<T>> {
  const { db, llm } = deps;
  const now = deps.now ?? (() => new Date());
  const control = await getAgentControl(db, params.agent, now());

  const base: Pick<AgentRunLogRow, "agent" | "step" | "leadId" | "simulated"> = {
    agent: params.agent,
    step: params.step,
    leadId: params.leadId ?? null,
    simulated: control.simulation,
  };

  // 1. Coupe-circuits : aucun appel au modèle.
  if (!control.enabled) {
    const message = control.reason ?? "Agent arrêté.";
    const runId = await logAgentRun(db, {
      ...base,
      status: "bloque",
      error: message,
      output: { blockedBy: "agent_arrete" },
      createdAt: now(),
    });
    return { ok: false, reason: "agent_arrete", message, runId };
  }
  if (control.aiBudgetExceeded && !control.critical) {
    const message = control.reason ?? "Plafond de coût IA mensuel atteint.";
    const runId = await logAgentRun(db, {
      ...base,
      status: "bloque",
      error: message,
      output: { blockedBy: "plafond_ia_atteint" },
      createdAt: now(),
    });
    return { ok: false, reason: "plafond_ia_atteint", message, runId };
  }

  const ia = await getSetting(db, "ia");
  if (Object.keys(ia.prixModeles).length === 0) {
    // Sans tarif, le coût serait compté à 0 et le plafond deviendrait inopérant : on refuse.
    const message = "Aucun tarif de modèle IA configuré (Réglages, rubrique IA) : appel refusé.";
    await logAgentRun(db, { ...base, status: "erreur", model: params.model, error: message, createdAt: now() });
    throw new Error(message);
  }

  // 2. Schéma JSON imposé au modèle.
  const jsonSchema = zodToJsonSchema(params.schema);

  let maxTokens = params.maxTokens ?? DEFAULT_MAX_TOKENS;
  let correction: string | null = null;
  let lastRunId: string | undefined;
  let lastIssues: OutputIssue[] = [];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const request: LlmRequest = {
      model: params.model,
      system: params.system,
      userContent: correction ? `${params.userContent}\n\n${correction}` : params.userContent,
      maxTokens,
      jsonSchema,
      ...(params.effort ? { effort: params.effort } : {}),
    };
    const input =
      params.logInput !== undefined ? params.logInput : { system: request.system, userContent: request.userContent };

    // 3. Appel au modèle.
    const startedAt = performance.now();
    let response: LlmResponse;
    try {
      response = await llm.complete(request);
    } catch (err) {
      try {
        await logAgentRun(db, {
          ...base,
          status: "erreur",
          model: params.model,
          input,
          output: { attempt, ...(correction ? { correctionNote: correction } : {}) },
          error: describeError(err),
          durationMs: elapsedMs(startedAt),
          createdAt: now(),
        });
      } catch {
        // L'erreur d'origine prime : elle est relevée ci-dessous.
      }
      throw err;
    }
    const durationMs = elapsedMs(startedAt);

    // 4. Coût (jamais 0 pour un modèle inconnu : tarif le plus cher configuré).
    const priced = resolveModelPrice(ia.prixModeles, [response.model, params.model]);
    if (!priced) throw new Error("Tarifs IA introuvables");
    const costMicroEur = computeCostMicroEur(response, priced.price, ia.tauxUsdEur);

    // 5. Validation de la sortie.
    const validation = await validateOutput(params.schema, jsonSchema, response.text);

    const runId = await logAgentRun(db, {
      ...base,
      status: validation.ok ? "ok" : "sortie_invalide",
      model: response.model,
      input,
      output: {
        attempt,
        stopReason: response.stopReason ?? null,
        raw: response.text,
        ...(validation.ok ? { parsed: validation.data } : { issues: validation.issues }),
        ...(correction ? { correctionNote: correction } : {}),
        ...(priced.source !== "exact" ? { priceSource: priced.source, priceModel: priced.matchedModel } : {}),
        ...(control.aiBudgetExceeded ? { aiBudgetExceeded: true } : {}),
      },
      inputTokens: response.inputTokens,
      outputTokens: response.outputTokens,
      costMicroEur,
      durationMs,
      error: validation.ok ? null : `Sortie IA invalide (tentative ${attempt}) : ${summarizeIssues(validation.issues)}`,
      createdAt: now(),
    });

    if (validation.ok) return { ok: true, data: validation.data, runId, attempts: attempt };

    lastRunId = runId;
    lastIssues = validation.issues;
    correction = buildCorrectionNote(validation.issues);
    // Réponse tronquée : on laisse davantage de place au rejeu.
    if (response.stopReason === "max_tokens") maxTokens = Math.max(maxTokens, Math.min(maxTokens * 2, MAX_RETRY_TOKENS));
  }

  return {
    ok: false,
    reason: "sortie_invalide",
    message: `Sortie IA invalide après ${MAX_ATTEMPTS} tentatives : ${summarizeIssues(lastIssues)}`,
    runId: lastRunId,
  };
}
