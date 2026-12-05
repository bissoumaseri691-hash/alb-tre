/**
 * Étape 3 de l'agent 2 : le pré-devis entre dans la file « À valider » (une seule entrée par
 * devis), la demande passe en « devis à valider » et l'équipe est prévenue (Telegram : prénom,
 * prestation, montant, commune, lien ; jamais de coordonnées).
 *
 * Rien ne part chez le client ici : l'envoi viendra après validation humaine (2c, 2d).
 * Idempotente : rejouée, elle ne crée ni seconde validation, ni second événement, ni seconde alerte.
 */
import { and, eq } from "drizzle-orm";
import { approvals, contacts, leads, quotes, type Quote } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { changeLeadStatus } from "@/lib/crm";
import { withTransaction } from "@/lib/crm/utils";
import { SERVICES, isServiceKey } from "@/lib/domain";
import { formatEuros } from "@/lib/pricing";
import { DEVIS_EVENT_TYPES, notifyOwnersOnceForDevis, quoteReviewPath, recordDevisEventOnce } from "./journal";
import { DEVIS_ACTOR, DEVIS_AGENT, type DevisNotifyingDeps, type SubmitResult } from "./types";

/** Résumé affiché dans la file « À valider » (le prénom est affiché à part par la file). */
export function approvalSummary(quote: Pick<Quote, "needsVisit" | "totalTtcCents" | "vatRateBp" | "belowCost">, service: string | null): string {
  const label = service && isServiceKey(service) ? SERVICES[service].label : "Prestation";
  if (quote.needsVisit || quote.totalTtcCents === null) return `Visite à proposer — ${label}`;
  const amount = `${formatEuros(quote.totalTtcCents)}${quote.vatRateBp === null ? "" : " TTC"}`;
  return `Pré-devis ${amount} — ${label}${quote.belowCost ? " · sous le coût" : ""}`;
}

/** Aperçu enregistré avec la validation (identifiants et chiffres du moteur, aucune coordonnée). */
function approvalPreview(quote: Quote): Record<string, unknown> {
  return {
    quoteId: quote.id,
    version: quote.version,
    resultat: quote.needsVisit ? "visite" : "devis",
    totalHtCents: quote.totalHtCents,
    totalTtcCents: quote.totalTtcCents,
    vatRateBp: quote.vatRateBp,
    estimatedMinutes: quote.estimatedMinutes,
    agentsCount: quote.agentsCount,
    belowCost: quote.belowCost,
    redige: quote.description !== null,
  };
}

async function pendingApprovalId(db: DbOrTx, quoteId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: approvals.id })
    .from(approvals)
    .where(and(eq(approvals.objectType, "quote"), eq(approvals.objectId, quoteId), eq(approvals.status, "en_attente")))
    .limit(1);
  return row?.id ?? null;
}

export async function submitQuoteStep(deps: DevisNotifyingDeps, quoteId: string): Promise<SubmitResult> {
  const { db } = deps;
  const result = await withTransaction(db, async (tx): Promise<SubmitResult & { leadId?: string }> => {
    const [quote] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).limit(1).for("update");
    if (!quote) throw new Error(`Devis introuvable : ${quoteId}`);
    // Déjà tranché par une personne (validé, refusé…) : plus rien à soumettre.
    if (quote.status !== "brouillon" && quote.status !== "a_valider") return { status: "inchange" };

    const [lead] = await tx.select().from(leads).where(eq(leads.id, quote.leadId)).limit(1).for("update");
    if (!lead) throw new Error(`Demande introuvable pour le devis ${quoteId}`);
    if (lead.status !== "qualifie" && lead.status !== "devis_a_valider") {
      // Une personne a déplacé la demande pendant le calcul : son choix prime, le brouillon reste.
      await recordDevisEventOnce(tx, {
        leadId: lead.id,
        type: DEVIS_EVENT_TYPES.nonSoumis,
        ref: `quote:${quote.id}`,
        data: { quoteId: quote.id, statut: lead.status },
      });
      return { status: "inchange" };
    }

    const now = deps.now();
    if (quote.status === "brouillon") {
      await tx.update(quotes).set({ status: "a_valider", updatedAt: now }).where(and(eq(quotes.id, quote.id), eq(quotes.status, "brouillon")));
    }
    // Une seule validation en attente par devis (index unique partiel) : un rejeu n'en crée pas d'autre.
    await tx
      .insert(approvals)
      .values({
        type: "devis",
        objectType: "quote",
        objectId: quote.id,
        leadId: lead.id,
        summary: approvalSummary(quote, lead.service),
        preview: approvalPreview(quote),
        proposedBy: DEVIS_AGENT,
      })
      .onConflictDoNothing();
    const approvalId = await pendingApprovalId(tx, quote.id);

    if (lead.status === "qualifie") {
      await changeLeadStatus(tx, { leadId: lead.id, to: "devis_a_valider", ...DEVIS_ACTOR, now });
    }
    await recordDevisEventOnce(tx, {
      leadId: lead.id,
      type: DEVIS_EVENT_TYPES.soumis,
      ref: `quote:${quote.id}`,
      data: { quoteId: quote.id, approvalId },
    });
    return { status: "soumis", leadId: lead.id, ...(approvalId ? { approvalId } : {}) };
  });

  if (result.status === "soumis" && result.leadId) {
    const [row] = await db
      .select({ firstName: contacts.firstName, service: leads.service, city: leads.city, quote: quotes })
      .from(quotes)
      .innerJoin(leads, eq(leads.id, quotes.leadId))
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(eq(quotes.id, quoteId))
      .limit(1);
    if (row) {
      await notifyOwnersOnceForDevis(deps, {
        leadId: result.leadId,
        ref: `devis:${quoteId}`,
        notification: {
          kind: row.quote.needsVisit ? "devis_visite" : "devis_a_valider",
          firstName: row.firstName,
          service: row.service,
          amountCents: row.quote.needsVisit ? null : row.quote.totalTtcCents,
          city: row.city,
          path: quoteReviewPath(quoteId),
        },
      });
    }
  }
  return { status: result.status, ...(result.approvalId ? { approvalId: result.approvalId } : {}) };
}
