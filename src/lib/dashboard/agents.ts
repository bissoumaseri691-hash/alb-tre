import "server-only";
import { and, count, desc, eq, gte, lt, sql, sum } from "drizzle-orm";
import { z } from "zod";
import { agentRuns, settings } from "@/db/schema";
import type { Db, DbOrTx } from "@/db/types";
import { getAiBudgetStatus, listAgentControls, sanitizeErrorText } from "@/lib/agents";
import { monthBoundsInTimeZone } from "@/lib/ai/month";
import { can, type CurrentUser } from "@/lib/auth";
import { AGENT_KEYS, AGENT_LABELS, type AgentKey, type AgentRunStatus } from "@/lib/domain";
import { getSetting, setSetting } from "@/lib/settings";
import { actionError, actionErrorFromZod, actionOk, type ActionResult } from "./context";
import { AGENT_RUN_STATUS_LABELS } from "./format";

/**
 * Écran « Agents » (SPEC « Tableau de bord » 6 et « Coupe-circuits ») : interrupteurs, mode
 * simulation, coût IA du mois, dernières exécutions et erreurs. Le journal est en lecture
 * seule : aucune action ne modifie ni ne supprime une ligne de `agent_runs`.
 *
 * Ni l'entrée ni la sortie d'une exécution ne sont lues ici : elles contiennent le texte des
 * demandes. L'écran montre l'étape, le modèle, le coût, le statut et l'erreur (déjà masquée à
 * l'écriture, masquée de nouveau à la lecture par prudence), avec un lien vers la demande.
 */

/** Nombre de lignes du journal affichées. */
export const AGENT_RUNS_PAGE_SIZE = 50;

/** Longueur maximale d'un message d'erreur affiché dans le tableau (le reste est coupé). */
const ERROR_DISPLAY_MAX = 300;

/** Phase où chaque agent est construit (SPEC « Phases ») : avant, l'interrupteur n'a pas d'effet. */
export const AGENT_PHASES: Record<AgentKey, number> = {
  collecte: 1,
  devis: 2,
  relances: 3,
  pub: 4,
  veille: 5,
};

/**
 * Dernière phase dont l'agent est construit : les cinq agents existent (5 décembre 2026 ; agent 4
 * en lecture seule pour l'instant : résultats, rapport et alertes).
 */
export const CURRENT_PHASE = 5;

// ---------------------------------------------------------------------------
// Lecture
// ---------------------------------------------------------------------------

export type AgentMonthStats = { runs: number; errors: number; costMicroEur: number };

export type AgentCard = {
  key: AgentKey;
  label: string;
  /** Faux tant que la phase de l'agent n'est pas construite. */
  available: boolean;
  phase: number;
  actif: boolean;
  /** Simulation propre à l'agent (réglage). */
  simulation: boolean;
  /** Simulation effective : globale OU propre à l'agent. */
  simulationEffective: boolean;
  critique: boolean;
  canRun: boolean;
  /** Pourquoi l'agent ne tourne pas (interrupteur, plafond IA). */
  reason: string | null;
  month: AgentMonthStats;
};

export type AgentRunRow = {
  id: string;
  createdAt: Date;
  agent: string;
  agentLabel: string;
  step: string;
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  costMicroEur: number;
  durationMs: number | null;
  status: AgentRunStatus;
  statusLabel: string;
  /** Vrai pour les lignes à afficher en rouge (échec ou sortie IA invalide). */
  failed: boolean;
  error: string | null;
  simulated: boolean;
  leadId: string | null;
};

export type AiBudgetView = {
  spentMicroEur: number;
  capMicroEur: number;
  /** Part consommée, bornée à [0, 1] (barre de progression). */
  ratio: number;
  exceeded: boolean;
};

export type AgentsPage = {
  simulationGlobale: boolean;
  budget: AiBudgetView;
  agents: AgentCard[];
  runs: AgentRunRow[];
  /** Erreurs (tous agents) depuis le début du mois. */
  monthErrors: number;
};

/** Une exécution est « en erreur » (ligne rouge) quand elle a échoué ou que la sortie IA était invalide. */
export function isFailedRun(status: AgentRunStatus): boolean {
  return status === "erreur" || status === "sortie_invalide";
}

export function budgetView(spentMicroEur: number, capMicroEur: number): AiBudgetView {
  const ratio = capMicroEur > 0 ? Math.min(1, Math.max(0, spentMicroEur / capMicroEur)) : 1;
  return { spentMicroEur, capMicroEur, ratio, exceeded: spentMicroEur >= capMicroEur };
}

/** Message d'erreur affichable : secrets masqués, une seule ligne, longueur bornée. */
export function displayRunError(error: string | null): string | null {
  if (!error) return null;
  const line = sanitizeErrorText(error).replace(/\s+/g, " ").trim();
  if (!line) return null;
  return line.length > ERROR_DISPLAY_MAX ? `${line.slice(0, ERROR_DISPLAY_MAX)}…` : line;
}

function agentLabelOf(agent: string): string {
  return (AGENT_LABELS as Record<string, string>)[agent] ?? agent;
}

/** Exécutions, erreurs et coût de chaque agent sur le mois civil en cours (fuseau des réglages). */
export async function agentMonthStats(db: DbOrTx, now: Date): Promise<Record<string, AgentMonthStats>> {
  const { fuseau } = await getSetting(db, "horaires");
  const { start, end } = monthBoundsInTimeZone(now, fuseau);
  const rows = await db
    .select({
      agent: agentRuns.agent,
      runs: count(),
      errors: sql<number>`count(*) filter (where ${agentRuns.status} in ('erreur', 'sortie_invalide'))`,
      cost: sum(agentRuns.costMicroEur),
    })
    .from(agentRuns)
    .where(and(gte(agentRuns.createdAt, start), lt(agentRuns.createdAt, end)))
    .groupBy(agentRuns.agent);
  const stats: Record<string, AgentMonthStats> = {};
  for (const row of rows) {
    stats[row.agent] = { runs: Number(row.runs), errors: Number(row.errors), costMicroEur: Number(row.cost ?? 0) };
  }
  return stats;
}

/** Les dernières exécutions, les plus récentes d'abord. */
export async function listRecentAgentRuns(db: DbOrTx, limit: number = AGENT_RUNS_PAGE_SIZE): Promise<AgentRunRow[]> {
  const rows = await db
    .select({
      id: agentRuns.id,
      createdAt: agentRuns.createdAt,
      agent: agentRuns.agent,
      step: agentRuns.step,
      model: agentRuns.model,
      inputTokens: agentRuns.inputTokens,
      outputTokens: agentRuns.outputTokens,
      costMicroEur: agentRuns.costMicroEur,
      durationMs: agentRuns.durationMs,
      status: agentRuns.status,
      error: agentRuns.error,
      simulated: agentRuns.simulated,
      leadId: agentRuns.leadId,
    })
    .from(agentRuns)
    .orderBy(desc(agentRuns.createdAt), desc(agentRuns.id))
    .limit(limit);
  return rows.map((row) => ({
    ...row,
    costMicroEur: Number(row.costMicroEur),
    agentLabel: agentLabelOf(row.agent),
    statusLabel: AGENT_RUN_STATUS_LABELS[row.status] ?? row.status,
    failed: isFailedRun(row.status),
    error: displayRunError(row.error),
  }));
}

/** Tout ce qu'affiche l'écran « Agents ». */
export async function loadAgentsPage(db: DbOrTx, now: Date = new Date()): Promise<AgentsPage> {
  const [agentsSettings, controls, budget, stats, runs] = await Promise.all([
    getSetting(db, "agents"),
    listAgentControls(db, now),
    getAiBudgetStatus(db, now),
    agentMonthStats(db, now),
    listRecentAgentRuns(db),
  ]);
  const agents = controls.map((control): AgentCard => {
    const own = agentsSettings.agents[control.agent];
    return {
      key: control.agent,
      label: AGENT_LABELS[control.agent],
      available: AGENT_PHASES[control.agent] <= CURRENT_PHASE,
      phase: AGENT_PHASES[control.agent],
      actif: own.actif,
      simulation: own.simulation,
      simulationEffective: control.simulation,
      critique: own.critique,
      canRun: control.canRun,
      reason: control.reason ?? null,
      month: stats[control.agent] ?? { runs: 0, errors: 0, costMicroEur: 0 },
    };
  });
  const monthErrors = Object.values(stats).reduce((total, s) => total + s.errors, 0);
  return {
    simulationGlobale: agentsSettings.simulationGlobale,
    budget: budgetView(budget.spentMicroEur, budget.capMicroEur),
    agents,
    runs,
    monthErrors,
  };
}

// ---------------------------------------------------------------------------
// Actions (interrupteurs)
// ---------------------------------------------------------------------------

type Actor = Pick<CurrentUser, "id" | "role">;

const FORBIDDEN = "Seul le propriétaire peut modifier les agents.";

/** Valeur d'un interrupteur envoyée par le formulaire. */
const OnOff = z.enum(["on", "off"], { error: "Valeur d'interrupteur invalide." });

export const GlobalSimulationSchema = z.object({
  value: OnOff,
  /** Obligatoire pour COUPER la simulation : posé par la fenêtre de confirmation. */
  confirm: z.literal("oui").optional().catch(undefined),
});

export const AGENT_SWITCH_FIELDS = ["actif", "simulation", "critique"] as const;
export type AgentSwitchField = (typeof AGENT_SWITCH_FIELDS)[number];

export const AgentSwitchSchema = z.object({
  agent: z.enum(AGENT_KEYS, { error: "Agent inconnu." }),
  field: z.enum(AGENT_SWITCH_FIELDS, { error: "Réglage inconnu." }),
  value: OnOff,
});

function formObject(form: FormData): Record<string, unknown> {
  return Object.fromEntries(form.entries());
}

/**
 * Lit, modifie et réécrit le réglage `agents` dans une transaction, la ligne verrouillée :
 * deux clics rapprochés (ou deux onglets) ne s'écrasent pas l'un l'autre.
 */
async function updateAgentsSetting(
  db: Db,
  actor: Actor,
  change: (current: Awaited<ReturnType<typeof getSetting<"agents">>>) => void,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.select({ key: settings.key }).from(settings).where(eq(settings.key, "agents")).for("update");
    const current = await getSetting(tx, "agents");
    change(current);
    await setSetting(tx, "agents", current, actor.id);
  });
}

/**
 * Active ou coupe le mode simulation global. Le couper exige `confirm=oui` : à partir de là,
 * les messages partent réellement vers les clients (après validation ou pré-approbation).
 */
export async function setGlobalSimulation(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "agents:toggle")) return actionError(FORBIDDEN);
  const parsed = GlobalSimulationSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  const enable = parsed.data.value === "on";
  if (!enable && parsed.data.confirm !== "oui") {
    return actionError("Confirmez d'abord : sans simulation, les messages partiront réellement aux clients.");
  }
  await updateAgentsSetting(db, actor, (current) => {
    current.simulationGlobale = enable;
  });
  return actionOk(
    enable
      ? "Mode simulation activé : plus aucun message ne part vers un client."
      : "Mode simulation coupé : les messages validés ou pré-approuvés partiront réellement.",
  );
}

const SWITCH_MESSAGES: Record<AgentSwitchField, { on: string; off: string }> = {
  actif: { on: "Agent activé.", off: "Agent arrêté." },
  simulation: { on: "Simulation activée pour cet agent.", off: "Simulation coupée pour cet agent." },
  critique: {
    on: "Agent marqué critique : il continue au-delà du plafond IA.",
    off: "Agent non critique : il s'arrête quand le plafond IA est atteint.",
  },
};

/** Change un interrupteur d'un agent (actif, simulation propre, critique). */
export async function setAgentSwitch(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "agents:toggle")) return actionError(FORBIDDEN);
  const parsed = AgentSwitchSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error, "Changement refusé.");
  const { agent, field, value } = parsed.data;
  await updateAgentsSetting(db, actor, (current) => {
    current.agents[agent][field] = value === "on";
  });
  return actionOk(SWITCH_MESSAGES[field][value]);
}
