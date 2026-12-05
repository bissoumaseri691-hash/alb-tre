import { and, asc, eq, inArray, isNull, lte, notExists, sql } from "drizzle-orm";
import { contacts, leadEvents, leads } from "@/db/schema";
import type { Db } from "@/db/types";
import { getAgentControl } from "@/lib/agents";
import { INBOUND_SOURCES } from "@/lib/domain";
import { getSetting } from "@/lib/settings";
import { COLLECTE_EVENT_TYPES, leadPath, notifyOwnersOnce, recordLeadEventOnce } from "./journal";
import { COLLECTE_AGENT, type NotifyingDeps } from "./types";

/**
 * Filet de sécurité de l'agent 1 (tâche planifiée).
 *
 * - `findLeadsToReprocess` : demandes restées « nouveau » sans avoir été traitées (événement
 *   Inngest perdu, agent arrêté puis rallumé) ; chacune est renvoyée UNE fois dans le circuit.
 * - `alertUnprocessedLeads` : demandes toujours « nouveau » après
 *   `collecte.alerteLeadNonTraiteMinutes` (30 min par défaut, SPEC) : les propriétaires sont
 *   prévenus une fois par demande.
 */

/** Nombre maximal de demandes renvoyées ou signalées par passage. */
export const SAFETY_BATCH_LIMIT = 100;

/** Marqueur du renvoi unique d'une demande dans le circuit. */
const REPROCESS_REF = "filet_de_securite";
const ALERT_REF = "alerte_non_traite";

/**
 * Types d'événements qui prouvent que la demande a déjà été prise en charge (ou confiée à une
 * personne) : elle n'est pas renvoyée dans le circuit.
 */
const HANDLED_EVENT_TYPES = [
  COLLECTE_EVENT_TYPES.retraitement,
  COLLECTE_EVENT_TYPES.sortieIaInvalide,
  COLLECTE_EVENT_TYPES.erreurTraitement,
  COLLECTE_EVENT_TYPES.interventionHumaineRequise,
];

function minutesAgo(now: Date, minutes: number): Date {
  return new Date(now.getTime() - minutes * 60_000);
}

/**
 * Demandes entrantes restées « nouveau » depuis plus de `olderThanMinutes`, sans extraction ni
 * prise en charge. Chaque demande renvoyée reçoit un marqueur `retraitement` : elle ne sera plus
 * jamais renvoyée (si elle échoue encore, l'alerte « non traité » prévient une personne).
 * Agent arrêté ou plafond atteint : rien n'est renvoyé (le marqueur unique n'est pas gaspillé).
 * L'appelant émet ensuite l'événement « lead reçu » (id unique de reprise) pour chaque demande.
 */
export async function findLeadsToReprocess(
  deps: { db: Db; now: () => Date },
  olderThanMinutes: number,
): Promise<string[]> {
  const { db } = deps;
  const now = deps.now();
  const control = await getAgentControl(db, COLLECTE_AGENT, now);
  if (!control.canRun) return [];

  const rows = await db
    .select({ id: leads.id })
    .from(leads)
    .where(
      and(
        eq(leads.status, "nouveau"),
        inArray(leads.source, [...INBOUND_SOURCES]),
        lte(leads.receivedAt, minutesAgo(now, Math.max(0, olderThanMinutes))),
        isNull(leads.extracted),
        notExists(
          db
            .select({ one: sql`1` })
            .from(leadEvents)
            .where(and(eq(leadEvents.leadId, leads.id), inArray(leadEvents.type, HANDLED_EVENT_TYPES))),
        ),
      ),
    )
    .orderBy(asc(leads.receivedAt))
    .limit(SAFETY_BATCH_LIMIT);

  const ids: string[] = [];
  for (const row of rows) {
    const marked = await recordLeadEventOnce(db, {
      leadId: row.id,
      type: COLLECTE_EVENT_TYPES.retraitement,
      ref: REPROCESS_REF,
      data: { motif: "non_traite" },
    });
    if (marked) ids.push(row.id);
  }
  return ids;
}

/**
 * Prévient les propriétaires, une fois par demande, de chaque demande entrante encore
 * « nouveau » au-delà du délai réglé (`collecte.alerteLeadNonTraiteMinutes`).
 */
export async function alertUnprocessedLeads(deps: NotifyingDeps): Promise<{ alerted: number }> {
  const { db } = deps;
  const now = deps.now();
  const { alerteLeadNonTraiteMinutes } = await getSetting(db, "collecte");

  const rows = await db
    .select({ id: leads.id, service: leads.service, firstName: contacts.firstName })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(
      and(
        eq(leads.status, "nouveau"),
        inArray(leads.source, [...INBOUND_SOURCES]),
        lte(leads.receivedAt, minutesAgo(now, alerteLeadNonTraiteMinutes)),
        notExists(
          db
            .select({ one: sql`1` })
            .from(leadEvents)
            .where(
              and(
                eq(leadEvents.leadId, leads.id),
                eq(leadEvents.type, COLLECTE_EVENT_TYPES.alerteNonTraite),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(leads.receivedAt))
    .limit(SAFETY_BATCH_LIMIT);

  let alerted = 0;
  for (const row of rows) {
    const written = await recordLeadEventOnce(db, {
      leadId: row.id,
      type: COLLECTE_EVENT_TYPES.alerteNonTraite,
      ref: ALERT_REF,
      data: { delaiMinutes: alerteLeadNonTraiteMinutes },
    });
    if (!written) continue;
    await notifyOwnersOnce(deps, {
      leadId: row.id,
      ref: ALERT_REF,
      notification: {
        kind: "lead_non_traite",
        firstName: row.firstName,
        service: row.service,
        path: leadPath(row.id),
      },
    });
    alerted += 1;
  }
  return { alerted };
}
