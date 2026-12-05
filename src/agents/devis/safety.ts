/**
 * Filet de sécurité de l'agent 2 : une demande « qualifiée » récemment, sans aucun devis, est
 * renvoyée UNE fois dans le circuit (événement perdu, demande qualifiée à la main depuis le
 * pipeline ou la saisie manuelle).
 *
 * Fenêtre limitée aux qualifications des dernières 24 h : une demande ancienne, rouverte par une
 * personne, ne reçoit pas de pré-devis automatique (et la mise en service de l'agent ne chiffre
 * pas tout l'historique).
 */
import { and, eq, gte, lte, notExists, notInArray, sql } from "drizzle-orm";
import { leadEvents, leads, quotes } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { VEILLE_SOURCES } from "@/lib/domain";
import { recordDevisEventOnce } from "./journal";

export const QUOTE_SAFETY_WINDOW_HOURS = 24;

/** Type et référence du marqueur « renvoyée une fois » (libellé : « Renvoyée dans le circuit automatique »). */
export const QUOTE_RETRY_EVENT = { type: "retraitement", ref: "devis" } as const;

export async function findQualifiedLeadsWithoutQuote(
  deps: { db: DbOrTx; now: () => Date },
  olderThanMinutes: number,
  limit = 50,
): Promise<string[]> {
  const now = deps.now();
  const before = new Date(now.getTime() - olderThanMinutes * 60_000);
  const after = new Date(now.getTime() - QUOTE_SAFETY_WINDOW_HOURS * 3_600_000);
  const rows = await deps.db
    .select({ id: leads.id })
    .from(leads)
    .where(
      and(
        eq(leads.status, "qualifie"),
        // Prospects de la veille B2B passés « à appeler » : pas de pré-devis automatique.
        notInArray(leads.source, [...VEILLE_SOURCES]),
        gte(leads.qualifiedAt, after),
        lte(leads.qualifiedAt, before),
        notExists(deps.db.select({ one: sql`1` }).from(quotes).where(eq(quotes.leadId, leads.id))),
        notExists(
          deps.db
            .select({ one: sql`1` })
            .from(leadEvents)
            .where(and(eq(leadEvents.leadId, leads.id), eq(leadEvents.type, QUOTE_RETRY_EVENT.type), sql`${leadEvents.data}->>'ref' = ${QUOTE_RETRY_EVENT.ref}`)),
        ),
      ),
    )
    .limit(limit);
  const ids: string[] = [];
  for (const { id } of rows) {
    // Marqueur posé avant le renvoi : la demande n'est renvoyée qu'une fois.
    if (await recordDevisEventOnce(deps.db, { leadId: id, type: QUOTE_RETRY_EVENT.type, ref: QUOTE_RETRY_EVENT.ref })) ids.push(id);
  }
  return ids;
}
