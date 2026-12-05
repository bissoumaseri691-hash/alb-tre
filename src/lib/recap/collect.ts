import { VEILLE_SOURCES } from "@/lib/domain";
import { and, asc, count, eq, gte, inArray, lt, notInArray, sql } from "drizzle-orm";
import { agentRuns, contacts, leadEvents, leads } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { getAiBudgetStatus } from "@/lib/agents";
import { countPendingApprovals } from "@/lib/approvals";
import { LEAD_EVENT_TYPES } from "@/lib/crm";
import { AGENT_LABELS, type LeadSource, type LeadStatus } from "@/lib/domain";
import { sanitizeFirstName } from "@/lib/messaging/sanitize";
import { getSetting } from "@/lib/settings";

/**
 * Contenu du récapitulatif du matin, lu en base. Règle SPEC des notifications internes : de
 * chaque demande, seulement le prénom, la prestation, le statut et le lien — jamais le nom,
 * le téléphone, l'email ni l'adresse (aucune colonne de ce genre n'est lue ici).
 */

/** Nombre maximal de demandes détaillées par rubrique (au-delà : « … et N autres »). */
export const RECAP_LIST_LIMIT = 15;

/** Une demande relancée reste sans réponse : on la signale à appeler 24 h après la relance. */
export const RELANCE_SANS_REPONSE_MS = 24 * 60 * 60_000;

/** Pourquoi une demande ouverte attend un appel (événements écrits par l'agent 1). */
export const CALL_REASONS = {
  intervention_humaine_requise: "Pas une demande de devis",
  complement_impossible: "Complément impossible par message",
  complement_incomplet: "Complément encore incomplet",
  alerte_non_traite: "Non traitée automatiquement",
  [LEAD_EVENT_TYPES.complementRelance]: "Relancée, sans réponse",
} as const satisfies Record<string, string>;
export type CallReason = keyof typeof CALL_REASONS;

const CALL_EVENT_TYPES = Object.keys(CALL_REASONS) as CallReason[];

/** Statuts où la demande attend encore une personne (après, elle a été traitée). */
const OPEN_STATUSES: LeadStatus[] = ["nouveau", "a_completer"];

export type RecapLead = {
  id: string;
  /** Prénom filtré (null s'il ressemble à autre chose qu'un prénom). */
  firstName: string | null;
  service: string | null;
  status: LeadStatus;
  source: LeadSource;
};

export type RecapCallLead = Omit<RecapLead, "source"> & { reason: CallReason };

export type MorningRecapData = {
  pendingApprovals: number;
  newLeads: { total: number; items: RecapLead[] };
  toCall: { total: number; items: RecapCallLead[] };
  agentErrors: { total: number; byAgent: Array<{ agent: string; label: string; count: number }> };
  aiBudget: { spentMicroEur: number; capMicroEur: number };
  simulation: boolean;
};

/** Demandes reçues dans [from, to[, les plus anciennes d'abord. */
async function newLeadsBetween(db: DbOrTx, from: Date, to: Date): Promise<MorningRecapData["newLeads"]> {
  // Prospects de la veille B2B exclus : ce ne sont pas des demandes de clients.
  const period = and(gte(leads.receivedAt, from), lt(leads.receivedAt, to), notInArray(leads.source, [...VEILLE_SOURCES]));
  const [items, [total]] = await Promise.all([
    db
      .select({
        id: leads.id,
        firstName: contacts.firstName,
        service: leads.service,
        status: leads.status,
        source: leads.source,
      })
      .from(leads)
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(period)
      .orderBy(asc(leads.receivedAt), asc(leads.id))
      .limit(RECAP_LIST_LIMIT),
    db.select({ value: count() }).from(leads).where(period),
  ]);
  return {
    total: Number(total?.value ?? 0),
    items: items.map((row) => ({ ...row, firstName: sanitizeFirstName(row.firstName) })),
  };
}

/**
 * Demandes ouvertes (« nouveau », « à compléter ») qu'une personne doit appeler : l'agent 1 a
 * passé la main (pas une demande de devis, complément impossible ou incomplet, alerte de
 * demande non traitée) ou la relance est restée sans réponse 24 h. Une note d'appel postérieure
 * au signalement la retire de la liste : quelqu'un a déjà appelé.
 */
async function leadsToCall(db: DbOrTx, now: Date): Promise<MorningRecapData["toCall"]> {
  const rows = await db
    .select({
      id: leads.id,
      firstName: contacts.firstName,
      service: leads.service,
      status: leads.status,
      complementReceivedAt: leads.complementReceivedAt,
      eventType: leadEvents.type,
      eventAt: leadEvents.createdAt,
    })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .innerJoin(leadEvents, eq(leadEvents.leadId, leads.id))
    .where(
      and(
        inArray(leads.status, OPEN_STATUSES),
        inArray(leadEvents.type, [...CALL_EVENT_TYPES, LEAD_EVENT_TYPES.noteAppel]),
      ),
    )
    .orderBy(asc(leadEvents.createdAt), asc(leadEvents.id));

  type Acc = { lead: Omit<RecapCallLead, "reason">; flag: { reason: CallReason; at: Date } | null; calledAt: Date | null };
  const byLead = new Map<string, Acc>();
  for (const row of rows) {
    const acc = byLead.get(row.id) ?? {
      lead: { id: row.id, firstName: sanitizeFirstName(row.firstName), service: row.service, status: row.status },
      flag: null,
      calledAt: null,
    };
    byLead.set(row.id, acc);
    if (row.eventType === LEAD_EVENT_TYPES.noteAppel) {
      acc.calledAt = row.eventAt;
      continue;
    }
    if (row.eventType === LEAD_EVENT_TYPES.complementRelance) {
      // Relance : à appeler seulement si rien n'est revenu 24 h après.
      const silent = row.status === "a_completer" && row.complementReceivedAt === null;
      if (!silent || now.getTime() - row.eventAt.getTime() < RELANCE_SANS_REPONSE_MS) continue;
      acc.flag = { reason: row.eventType, at: row.eventAt };
      continue;
    }
    acc.flag = { reason: row.eventType as CallReason, at: row.eventAt };
  }

  const pending = [...byLead.values()]
    .filter((acc): acc is Acc & { flag: NonNullable<Acc["flag"]> } => acc.flag !== null)
    .filter((acc) => acc.calledAt === null || acc.calledAt.getTime() < acc.flag.at.getTime())
    .sort((a, b) => a.flag.at.getTime() - b.flag.at.getTime() || a.lead.id.localeCompare(b.lead.id));
  return {
    total: pending.length,
    items: pending.slice(0, RECAP_LIST_LIMIT).map((acc) => ({ ...acc.lead, reason: acc.flag.reason })),
  };
}

/** Exécutions en erreur (erreur, sortie IA invalide) dans [from, to[, par agent. */
async function agentErrorsBetween(db: DbOrTx, from: Date, to: Date): Promise<MorningRecapData["agentErrors"]> {
  const rows = await db
    .select({ agent: agentRuns.agent, value: count() })
    .from(agentRuns)
    .where(
      and(
        gte(agentRuns.createdAt, from),
        lt(agentRuns.createdAt, to),
        inArray(agentRuns.status, ["erreur", "sortie_invalide"]),
      ),
    )
    .groupBy(agentRuns.agent)
    .orderBy(sql`count(*) desc`, asc(agentRuns.agent));
  const byAgent = rows.map((row) => ({
    agent: row.agent,
    label: (AGENT_LABELS as Record<string, string>)[row.agent] ?? row.agent,
    count: Number(row.value),
  }));
  return { total: byAgent.reduce((sum, row) => sum + row.count, 0), byAgent };
}

/** Rassemble le récapitulatif de la période [from, to[ ; `now` sert au coût IA du mois. */
export async function collectMorningRecap(
  db: DbOrTx,
  period: { from: Date; to: Date; now: Date },
): Promise<MorningRecapData> {
  const [pendingApprovals, newLeads, toCall, agentErrors, budget, agents] = await Promise.all([
    countPendingApprovals(db),
    newLeadsBetween(db, period.from, period.to),
    leadsToCall(db, period.now),
    agentErrorsBetween(db, period.from, period.to),
    getAiBudgetStatus(db, period.now),
    getSetting(db, "agents"),
  ]);
  return {
    pendingApprovals,
    newLeads,
    toCall,
    agentErrors,
    aiBudget: { spentMicroEur: budget.spentMicroEur, capMicroEur: budget.capMicroEur },
    simulation: agents.simulationGlobale,
  };
}
