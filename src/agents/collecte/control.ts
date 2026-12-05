import type { Contact, Lead } from "@/db/schema";
import { getAgentControl } from "@/lib/agents";
import { loadLeadContext } from "./context";
import { COLLECTE_EVENT_TYPES, leadPath, notifyOwnersOnce, recordLeadEventOnce } from "./journal";
import { COLLECTE_AGENT, type ControlResult, type NotifyingDeps } from "./types";

/**
 * Coupe-circuit de l'agent 1 (SPEC « Coupe-circuits »), vérifié AVANT toute action.
 *
 * Agent arrêté, ou plafond de coût IA atteint pour un agent non critique : la demande reste
 * « nouveau », l'historique le dit (`agent_bloque`) et les propriétaires sont prévenus une fois
 * par demande : un humain prend le relais. Quand l'agent est rallumé, le filet de sécurité
 * (`findLeadsToReprocess`) renvoie ces demandes dans le circuit.
 */

export type BlockedReason = NonNullable<ControlResult["reason"]>;

/** Écrit l'événement `agent_bloque` et prévient les propriétaires, une seule fois par demande et par motif. */
export async function reportAgentBlocked(
  deps: NotifyingDeps,
  ctx: { lead: Pick<Lead, "id" | "service">; contact: Pick<Contact, "firstName"> },
  reason: BlockedReason,
  detail?: string,
): Promise<void> {
  await recordLeadEventOnce(deps.db, {
    leadId: ctx.lead.id,
    type: COLLECTE_EVENT_TYPES.agentBloque,
    ref: reason,
    data: { motif: reason, ...(detail ? { detail } : {}) },
  });
  await notifyOwnersOnce(deps, {
    leadId: ctx.lead.id,
    ref: `agent_bloque:${reason}`,
    notification: {
      kind: "lead_non_traite",
      firstName: ctx.contact.firstName,
      service: ctx.lead.service,
      path: leadPath(ctx.lead.id),
    },
  });
}

/**
 * Vérifie que l'agent peut traiter cette demande.
 * `canRun: false` : ne rien faire de plus pour cette demande (un humain a été prévenu).
 */
export async function checkCollecteControl(deps: NotifyingDeps, leadId: string): Promise<ControlResult> {
  const ctx = await loadLeadContext(deps.db, leadId);
  const control = await getAgentControl(deps.db, COLLECTE_AGENT, deps.now());
  if (control.canRun) return { canRun: true };

  const reason: BlockedReason = control.enabled ? "plafond_ia_atteint" : "agent_arrete";
  // Une demande déjà traitée (par l'agent ou par une personne) n'attend rien de l'agent.
  if (ctx.lead.status === "nouveau") await reportAgentBlocked(deps, ctx, reason, control.reason);
  return { canRun: false, reason };
}
