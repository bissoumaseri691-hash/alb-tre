import "server-only";
/**
 * Écran « Veille B2B » : prospects du jour (agent 5) et décision humaine. L'agent ne contacte
 * personne : « À appeler » fait entrer le prospect dans le pipeline (« Qualifié », assigné à la
 * personne) ; « Écarter » le rejette avec un motif (gardé pour affiner les filtres).
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { contacts, leads } from "@/db/schema";
import type { Db, DbOrTx } from "@/db/types";
import { changeLeadStatus } from "@/lib/crm";
import { isUuid } from "@/lib/crm/utils";
import { VEILLE_SOURCES } from "@/lib/domain";

export type ProspectView = {
  id: string;
  source: "veille_boamp" | "veille_bodacc" | "veille_rnic";
  name: string;
  score: number | null;
  reason: string | null;
  summary: string | null;
  city: string | null;
  distanceKm: number | null;
  publishedAt: Date;
  deadline: string | null;
  url: string | null;
  windows: boolean;
};

export async function listProspects(db: DbOrTx, limit = 50): Promise<ProspectView[]> {
  const rows = await db
    .select({ lead: leads, company: contacts.companyName })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(and(inArray(leads.source, [...VEILLE_SOURCES]), eq(leads.status, "nouveau")))
    .orderBy(desc(leads.score), desc(leads.receivedAt))
    .limit(limit);
  return rows.map(({ lead, company }) => {
    const p = ((lead.rawPayload as { veille?: Record<string, unknown> }).veille ?? {}) as Record<string, unknown>;
    const reason = ((lead.extracted as { veille?: { raison?: unknown } } | null)?.veille?.raison ?? null) as string | null;
    return {
      id: lead.id,
      source: lead.source === "veille_boamp" || lead.source === "veille_rnic" ? lead.source : "veille_bodacc",
      name: company ?? "Sans nom",
      score: lead.score,
      reason: typeof reason === "string" ? reason : null,
      summary: lead.customerMessage,
      city: lead.city,
      distanceKm: lead.distanceKm,
      publishedAt: lead.receivedAt,
      deadline: typeof p.deadline === "string" ? p.deadline : null,
      url: typeof p.url === "string" && /^https:\/\/(www\.)?(boamp|bodacc)\.fr\//.test(p.url) ? p.url : null,
      windows: p.windows === true,
    };
  });
}

export class ProspectError extends Error {}

async function prospectLead(db: DbOrTx, leadId: string) {
  if (!isUuid(leadId)) throw new ProspectError("Prospect introuvable.");
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!lead || !VEILLE_SOURCES.includes(lead.source)) throw new ProspectError("Prospect introuvable.");
  if (lead.status !== "nouveau") throw new ProspectError("Ce prospect a déjà été traité.");
  return lead;
}

/** « À appeler » : le prospect entre dans le pipeline, assigné à la personne. */
export async function callProspect(db: Db, p: { leadId: string; userId: string }): Promise<void> {
  await db.transaction(async (tx) => {
    const lead = await prospectLead(tx, p.leadId);
    await changeLeadStatus(tx, { leadId: lead.id, to: "qualifie", actorType: "humain", actorId: p.userId });
    await tx.update(leads).set({ assignedTo: p.userId }).where(eq(leads.id, lead.id));
  });
}

/** « Écarter » : rejeté avec un motif (affinera les filtres). */
export async function dismissProspect(db: Db, p: { leadId: string; userId: string; reason: string }): Promise<void> {
  const reason = p.reason.trim();
  if (reason.length < 3) throw new ProspectError("Indiquez pourquoi ce prospect est écarté.");
  await db.transaction(async (tx) => {
    const lead = await prospectLead(tx, p.leadId);
    await changeLeadStatus(tx, { leadId: lead.id, to: "rejete", rejectionReason: "hors_service", detail: `Veille : ${reason.slice(0, 500)}`, actorType: "humain", actorId: p.userId });
  });
}
