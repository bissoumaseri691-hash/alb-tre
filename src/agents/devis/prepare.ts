/**
 * Étape 1 de l'agent 2 : calcul du pré-devis par le MOTEUR (aucun montant ne vient de l'IA) et
 * enregistrement d'un brouillon versionné dans `quotes`.
 *
 * Idempotente : un pré-devis en cours (brouillon ou à valider) est réutilisé ; une demande qui
 * n'est plus « qualifiée » (déplacée par une personne) n'est pas touchée.
 */
import { and, desc, eq, inArray, max } from "drizzle-orm";
import { loadLeadContext } from "@/agents/collecte/context";
import { quotes, type Quote } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { withTransaction } from "@/lib/crm/utils";
import { loadPricingConfig, loadWelcomeOffer, loadWindowGrid, priceWindows, windowPricingInput, type PricingResult } from "@/lib/pricing";
import { DEVIS_EVENT_TYPES, recordDevisEventOnce } from "./journal";
import type { DevisDeps, PrepareResult } from "./types";

/** Statuts d'un pré-devis encore « en cours » pour la demande (pas de second calcul). */
export const OPEN_QUOTE_STATUSES = ["brouillon", "a_valider"] as const satisfies ReadonlyArray<Quote["status"]>;

/** Pré-devis en cours de la demande (le plus récent), ou null. */
export async function findOpenQuote(db: DbOrTx, leadId: string): Promise<Quote | null> {
  const [row] = await db
    .select()
    .from(quotes)
    .where(and(eq(quotes.leadId, leadId), inArray(quotes.status, OPEN_QUOTE_STATUSES)))
    .orderBy(desc(quotes.version))
    .limit(1);
  return row ?? null;
}

/** Colonnes du devis tirées du résultat du moteur (« visite nécessaire » : aucun montant). */
function quoteColumns(result: PricingResult) {
  if (result.kind === "visite") {
    return {
      lines: [],
      totalHtCents: null,
      vatRateBp: null,
      vatCents: null,
      totalTtcCents: null,
      computedHtCents: null,
      estimatedMinutes: null,
      agentsCount: null,
      belowCost: false,
      needsVisit: true,
    };
  }
  return {
    lines: result.lines,
    totalHtCents: result.totalHtCents,
    vatRateBp: result.vatRateBp,
    vatCents: result.vatCents,
    totalTtcCents: result.totalTtcCents,
    // Montant calculé gardé à part : le montant final (après validation) sert au rapport des écarts.
    computedHtCents: result.totalHtCents,
    estimatedMinutes: result.estimatedMinutes,
    agentsCount: result.agentsCount,
    belowCost: result.belowCost,
    needsVisit: false,
  };
}

export async function prepareQuoteStep(deps: Pick<DevisDeps, "db">, leadId: string): Promise<PrepareResult> {
  const { db } = deps;
  const { lead, contact } = await loadLeadContext(db, leadId);

  const open = await findOpenQuote(db, lead.id);
  if (open) return { status: "existant", quoteId: open.id };
  // Une personne a déplacé la demande : l'agent ne fait rien (son choix prime).
  if (lead.status !== "qualifie") return { status: "inchange" };

  const baseInput = windowPricingInput(lead, contact.type);
  if (!baseInput) {
    await recordDevisEventOnce(db, {
      leadId: lead.id,
      type: DEVIS_EVENT_TYPES.nonChiffre,
      ref: `service:${lead.service ?? "aucun"}`,
      data: { service: lead.service },
    });
    return { status: "hors_moteur" };
  }

  const [stored, config, welcomeOffer] = await Promise.all([
    loadWindowGrid(db, baseInput.service),
    loadPricingConfig(db),
    loadWelcomeOffer(db, { leadId: lead.id, contactId: contact.id, receivedAt: lead.receivedAt, place: baseInput.details.lieu }),
  ]);
  // Offre de bienvenue : gardée dans l'entrée enregistrée avec le devis (trace du calcul).
  const input = { ...baseInput, welcomeOffer };
  const result = priceWindows(input, stored, config);

  return withTransaction(db, async (tx) => {
    const [{ last }] = await tx.select({ last: max(quotes.version) }).from(quotes).where(eq(quotes.leadId, lead.id));
    const [quote] = await tx
      .insert(quotes)
      .values({
        leadId: lead.id,
        version: (last ?? 0) + 1,
        // Tout ce qui a servi au calcul : entrée, grille utilisée, réglages, résultat complet.
        inputs: {
          moteur: "vitres",
          entree: input,
          grille: stored ? { id: stored.id, majLe: stored.updatedAt.toISOString() } : null,
          reglages: config,
          resultat: result,
        },
        ...quoteColumns(result),
        status: "brouillon",
      })
      .returning({ id: quotes.id, version: quotes.version });
    await recordDevisEventOnce(tx, {
      leadId: lead.id,
      type: DEVIS_EVENT_TYPES.prepare,
      ref: `quote:${quote.id}`,
      data: {
        quoteId: quote.id,
        version: quote.version,
        resultat: result.kind,
        totalTtcCents: result.kind === "devis" ? result.totalTtcCents : null,
        sousLeCout: result.kind === "devis" ? result.belowCost : false,
        raisons: result.kind === "visite" ? result.reasons.map((r) => r.code) : [],
      },
    });
    return { status: "cree" as const, quoteId: quote.id };
  });
}
