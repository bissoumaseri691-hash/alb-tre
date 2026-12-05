import type { DbOrTx } from "@/db/types";
import { monthlyAiCostMicroEur } from "@/lib/ai/monthly-cost";
import { AGENT_KEYS, type AgentKey } from "@/lib/domain";
import { getSetting, type SettingValue } from "@/lib/settings";

/**
 * Coupe-circuits des agents (SPEC « Coupe-circuits ») :
 * - interrupteur par agent (`actif`) ;
 * - mode simulation global (prioritaire) ou par agent : écrit en base sans rien envoyer ;
 * - plafond de coût IA mensuel : au-delà, seuls les agents critiques continuent.
 */
export type AgentControl = {
  agent: AgentKey;
  enabled: boolean;
  simulation: boolean;
  critical: boolean;
  aiBudgetExceeded: boolean;
  canRun: boolean;
  /** Raison lisible (en français) quand l'agent ne peut pas tourner. */
  reason?: string;
};

export type AiBudgetStatus = {
  spentMicroEur: number;
  capMicroEur: number;
  exceeded: boolean;
};

/** Convertit le plafond en euros (réglage) en micro-euros entiers. */
export function capEurToMicroEur(capEur: number): number {
  return Math.round(capEur * 1_000_000);
}

function formatEur(microEur: number): string {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(microEur / 1_000_000);
}

/** État du budget IA du mois en cours. */
export async function getAiBudgetStatus(db: DbOrTx, now: Date = new Date()): Promise<AiBudgetStatus> {
  const ia = await getSetting(db, "ia");
  const spentMicroEur = await monthlyAiCostMicroEur(db, now);
  const capMicroEur = capEurToMicroEur(ia.plafondMensuelEur);
  return { spentMicroEur, capMicroEur, exceeded: spentMicroEur >= capMicroEur };
}

function buildControl(
  agent: AgentKey,
  agentsSettings: SettingValue<"agents">,
  budget: AiBudgetStatus,
): AgentControl {
  const sw = agentsSettings.agents[agent];
  const enabled = sw.actif;
  const critical = sw.critique;
  const simulation = agentsSettings.simulationGlobale || sw.simulation;
  const aiBudgetExceeded = budget.exceeded;
  const canRun = enabled && (critical || !aiBudgetExceeded);

  const control: AgentControl = { agent, enabled, simulation, critical, aiBudgetExceeded, canRun };
  if (!enabled) {
    control.reason = "Agent arrêté (interrupteur désactivé dans « Agents »).";
  } else if (!canRun) {
    control.reason = `Plafond de coût IA mensuel atteint (${formatEur(budget.spentMicroEur)} sur ${formatEur(budget.capMicroEur)}) : agent non critique suspendu jusqu'au mois prochain.`;
  }
  return control;
}

/**
 * Lit l'état d'un agent : interrupteur, simulation, criticité et plafond IA.
 * `simulation` = simulation globale OU simulation de l'agent ;
 * `canRun` = actif ET (critique OU plafond non atteint).
 */
export async function getAgentControl(db: DbOrTx, agent: AgentKey, now: Date = new Date()): Promise<AgentControl> {
  const agentsSettings = await getSetting(db, "agents");
  const budget = await getAiBudgetStatus(db, now);
  return buildControl(agent, agentsSettings, budget);
}

/** État de tous les agents en une lecture (page « Agents » du tableau de bord). */
export async function listAgentControls(db: DbOrTx, now: Date = new Date()): Promise<AgentControl[]> {
  const agentsSettings = await getSetting(db, "agents");
  const budget = await getAiBudgetStatus(db, now);
  return AGENT_KEYS.map((agent) => buildControl(agent, agentsSettings, budget));
}
