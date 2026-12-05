"use server";

import { revalidatePath } from "next/cache";
import { prepareQuoteForLead } from "@/agents/devis";
import { getDb } from "@/db";
import { inngest, leadQualified } from "@/inngest/client";
import { createRuntimeDeps } from "@/inngest/deps";
import { runAction } from "@/lib/dashboard/actions";
import { actionError, actionOk, requirePermission, type ActionResult, type ActionState } from "@/lib/dashboard/context";
import { loadQuotePage, readLinesFromForm } from "@/lib/dashboard/quote-decision";
import { captureError } from "@/lib/observability";
import { QuoteDecisionError, QuoteNotFoundError, modifyAndValidateQuote, refuseQuote, validateQuote } from "@/lib/quotes";

/**
 * Décisions sur un devis (propriétaire uniquement, `approvals:decide` revérifié ici). Rien ne
 * part chez le client : l'envoi du devis (PDF) viendra après la validation.
 */

function quoteIdOf(form: FormData): string {
  return String(form.get("quoteId") ?? "");
}

function refresh(quoteId: string, leadId?: string): void {
  revalidatePath(`/devis/${quoteId}`);
  revalidatePath("/a-valider");
  if (leadId) revalidatePath(`/leads/${leadId}`);
  revalidatePath("/", "layout");
}

function decisionError(err: unknown): ActionResult | null {
  if (err instanceof QuoteNotFoundError) return actionError("Ce devis n'existe plus.");
  if (err instanceof QuoteDecisionError) return actionError(err.message);
  return null;
}

export async function validateQuoteAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("approvals:decide");
  return runAction("devis.valider", async () => {
    const quoteId = quoteIdOf(form);
    try {
      const { number } = await validateQuote(getDb(), { quoteId, userId: user.id });
      refresh(quoteId);
      return actionOk(number ? `Devis validé : n° ${number}. Appelez le client.` : "Visite validée : appelez le client pour la planifier.");
    } catch (err) {
      const known = decisionError(err);
      if (known) return known;
      throw err;
    }
  });
}

export async function modifyQuoteAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("approvals:decide");
  return runAction("devis.modifier", async () => {
    const quoteId = quoteIdOf(form);
    const page = await loadQuotePage(getDb(), quoteId);
    if (!page) return actionError("Ce devis n'existe plus.");
    const parsed = readLinesFromForm(form, page.lines);
    if ("error" in parsed) return actionError(parsed.error);
    try {
      const { number } = await modifyAndValidateQuote(getDb(), {
        quoteId,
        userId: user.id,
        lines: parsed.lines,
        reason: String(form.get("motif") ?? "").trim() || null,
        description: String(form.get("descriptif") ?? ""),
        coverMessage: String(form.get("message") ?? ""),
      });
      refresh(quoteId, page.lead.id);
      return actionOk(`Devis modifié et validé : n° ${number}. Appelez le client.`);
    } catch (err) {
      const known = decisionError(err);
      if (known) return known;
      throw err;
    }
  });
}

/** Nouveau calcul par l'agent 2 (après correction de la fiche) ; à défaut d'Inngest, tout de suite ici. */
async function relaunchQuote(leadId: string, quoteId: string): Promise<void> {
  try {
    await inngest.send(leadQualified.create({ leadId }, { id: `lead-qualifie-${leadId}-recalcul-${quoteId}` }));
  } catch (err) {
    captureError(err, { source: "devis.recalcul", etape: "inngest" });
    await prepareQuoteForLead(createRuntimeDeps(), leadId);
  }
}

export async function refuseQuoteAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("approvals:decide");
  return runAction("devis.refuser", async () => {
    const quoteId = quoteIdOf(form);
    const recalculate = form.get("recalculer") === "on";
    try {
      const { leadId } = await refuseQuote(getDb(), { quoteId, userId: user.id, reason: String(form.get("motif") ?? ""), recalculate });
      if (recalculate) {
        try {
          await relaunchQuote(leadId, quoteId);
        } catch (err) {
          captureError(err, { source: "devis.recalcul" });
          refresh(quoteId, leadId);
          return actionOk("Pré-devis refusé. Le nouveau calcul n'a pas pu être lancé : faites le devis depuis la fiche.");
        }
      }
      refresh(quoteId, leadId);
      return actionOk(recalculate ? "Pré-devis refusé : un nouveau calcul est lancé avec la fiche à jour." : "Pré-devis refusé : la demande redevient « Qualifié ».");
    } catch (err) {
      const known = decisionError(err);
      if (known) return known;
      throw err;
    }
  });
}
