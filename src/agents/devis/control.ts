/**
 * Coupe-circuit de l'agent 2, vérifié AVANT toute action (CLAUDE.md, principe 5).
 *
 * Agent arrêté (ou plafond IA atteint pour un agent non critique) : la demande reste
 * « qualifiée », l'historique le dit et les propriétaires sont prévenus une fois : une personne
 * fait le devis. Le mode simulation ne bloque rien ici : l'agent 2 n'envoie rien au client.
 */
import { loadLeadContext } from "@/agents/collecte/context";
import { getAgentControl } from "@/lib/agents";
import { DEVIS_EVENT_TYPES, notifyOwnersOnceForDevis, quotePath, recordDevisEventOnce } from "./journal";
import { DEVIS_AGENT, type DevisControlResult, type DevisNotifyingDeps } from "./types";

export async function checkDevisControl(deps: DevisNotifyingDeps, leadId: string): Promise<DevisControlResult> {
  const { lead, contact } = await loadLeadContext(deps.db, leadId);
  const control = await getAgentControl(deps.db, DEVIS_AGENT, deps.now());
  if (control.canRun) return { canRun: true };

  const reason = control.enabled ? "plafond_ia_atteint" : "agent_arrete";
  if (lead.status === "qualifie") {
    await recordDevisEventOnce(deps.db, {
      leadId: lead.id,
      type: DEVIS_EVENT_TYPES.agentBloque,
      ref: `devis:${reason}`,
      data: { agent: DEVIS_AGENT, motif: reason, ...(control.reason ? { detail: control.reason } : {}) },
    });
    await notifyOwnersOnceForDevis(deps, {
      leadId: lead.id,
      ref: `devis:agent_bloque:${reason}`,
      notification: { kind: "lead_non_traite", firstName: contact.firstName, service: lead.service, path: quotePath(lead.id) },
    });
  }
  return { canRun: false, reason };
}
