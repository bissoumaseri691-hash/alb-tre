import { agentRuns } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import type { AgentRunStatus } from "@/lib/domain";

/**
 * Journal des agents (table `agent_runs`).
 *
 * Chaque appel à un modèle d'IA y est écrit (entrée, sortie, modèle, jetons, coût, durée),
 * ainsi que les exécutions bloquées par un interrupteur ou par le plafond de coût IA.
 */

export type AgentRunLogRow = {
  agent: string;
  step: string;
  leadId?: string | null;
  input?: unknown;
  output?: unknown;
  model?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  /** Coût en micro-euros (entier positif ou nul). */
  costMicroEur?: number;
  durationMs?: number | null;
  status: AgentRunStatus;
  error?: string | null;
  simulated?: boolean;
  /** Horodatage explicite (horloge injectée). Par défaut : `now()` côté base. */
  createdAt?: Date;
};

/** Longueur maximale conservée pour un message d'erreur. */
const MAX_ERROR_LENGTH = 4000;

/**
 * Motifs de secrets connus, masqués dans les messages d'erreur avant écriture.
 * Défense en profondeur : les SDK n'incluent normalement pas les clés dans leurs erreurs.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]+/g, // Anthropic
  /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, // en-têtes d'autorisation
  /\bre_[A-Za-z0-9_]{16,}/g, // Resend
  /\bxkeysib-[A-Za-z0-9-]+/g, // Brevo
  /\b\d{6,12}:[A-Za-z0-9_-]{30,}/g, // jeton de bot Telegram
  /\bsb_secret_[A-Za-z0-9_-]+/g, // Supabase (clé secrète)
];

/** Masque les secrets reconnaissables dans un texte destiné au journal. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, "[secret masqué]");
  return out;
}

/** Prépare un message d'erreur pour le journal : secrets masqués, longueur bornée. */
export function sanitizeErrorText(error: string): string {
  const redacted = redactSecrets(error).replaceAll("\u0000", "");
  return redacted.length > MAX_ERROR_LENGTH ? `${redacted.slice(0, MAX_ERROR_LENGTH)}…` : redacted;
}

/** Décrit une erreur quelconque en une ligne, sans secret. */
export function describeError(err: unknown): string {
  if (err instanceof Error) {
    const status = (err as { status?: unknown }).status;
    const prefix = typeof status === "number" ? `[${err.name} ${status}] ` : `[${err.name}] `;
    return sanitizeErrorText(`${prefix}${err.message}`);
  }
  return sanitizeErrorText(typeof err === "string" ? err : "Erreur inconnue");
}

/**
 * Rend une valeur stockable en `jsonb` :
 * - `undefined` -> `null` ;
 * - caractère NUL retiré des chaînes (refusé par Postgres dans `jsonb`) ;
 * - `bigint` -> chaîne ; `Error` -> `{ name, message }` ;
 * - valeur non sérialisable (cycle…) -> marqueur explicite plutôt qu'un échec d'écriture.
 */
export function toJsonbSafe(value: unknown): unknown {
  if (value === undefined) return null;
  try {
    const json = JSON.stringify(value, (_key, v: unknown) => {
      if (typeof v === "string") return v.replaceAll("\u0000", "");
      if (typeof v === "bigint") return v.toString();
      if (v instanceof Error) return { name: v.name, message: sanitizeErrorText(v.message) };
      return v;
    });
    return json === undefined ? null : (JSON.parse(json) as unknown);
  } catch {
    return { nonSerialisable: true };
  }
}

function assertOptionalCount(name: string, value: number | null | undefined): void {
  if (value === null || value === undefined) return;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`agent_runs.${name} doit être un entier positif ou nul (reçu : ${value})`);
  }
}

/** Écrit une ligne dans `agent_runs` et renvoie son identifiant. */
export async function logAgentRun(db: DbOrTx, row: AgentRunLogRow): Promise<string> {
  const costMicroEur = row.costMicroEur ?? 0;
  assertOptionalCount("cost_micro_eur", costMicroEur);
  assertOptionalCount("input_tokens", row.inputTokens);
  assertOptionalCount("output_tokens", row.outputTokens);
  assertOptionalCount("duration_ms", row.durationMs);

  const [inserted] = await db
    .insert(agentRuns)
    .values({
      agent: row.agent,
      step: row.step,
      leadId: row.leadId ?? null,
      input: toJsonbSafe(row.input),
      output: toJsonbSafe(row.output),
      model: row.model ?? null,
      inputTokens: row.inputTokens ?? null,
      outputTokens: row.outputTokens ?? null,
      costMicroEur,
      durationMs: row.durationMs ?? null,
      status: row.status,
      error: row.error ? sanitizeErrorText(row.error) : null,
      simulated: row.simulated ?? false,
      ...(row.createdAt ? { createdAt: row.createdAt } : {}),
    })
    .returning({ id: agentRuns.id });
  return inserted.id;
}
