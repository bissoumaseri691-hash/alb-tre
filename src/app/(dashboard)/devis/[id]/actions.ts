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
import { MessageSendError } from "@/lib/messaging";
import { QuoteDecisionError, QuoteNotFoundError, modifyAndValidateQuote, refuseQuote, sendQuoteToClient, validateQuote } from "@/lib/quotes";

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

/** Motif de blocage (lib/messaging) → phrase pour la personne qui envoie. */
const BLOCKED: Record<string, string> = {
  opposition: "Le client s'est opposé aux messages : envoyez le devis vous-même (bouton « Télécharger le PDF »).",
  consentement_absent:
    "Pas de consentement enregistré pour écrire à ce client (demande saisie à la main ?) : téléchargez le PDF et envoyez-le vous-même.",
  destinataire_absent: "Pas d'adresse email valide pour ce client : téléchargez le PDF et envoyez-le vous-même.",
  validation_refusee: "L'envoi a été refusé dans la file « À valider ».",
};

/** Envoyer le devis validé au client par email, PDF joint. Propriétaire uniquement. */
export async function sendQuoteAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("approvals:decide");
  return runAction("devis.envoyer", async () => {
    const quoteId = quoteIdOf(form);
    try {
      const result = await sendQuoteToClient(createRuntimeDeps().messaging, { quoteId, userId: user.id });
      refresh(quoteId);
      switch (result.status) {
        case "envoye":
          return actionOk("Devis envoyé au client par email, PDF joint.");
        case "simule":
          return actionOk("Mode simulation : l'envoi est enregistré mais rien n'est parti. Coupez la simulation (écran Agents) pour envoyer pour de vrai.");
        case "sans_email":
          return actionError("Pas d'email pour ce client : téléchargez le PDF et envoyez-le vous-même.");
        case "bloque":
          return actionError(BLOCKED[result.detail] ?? `Envoi bloqué (${result.detail}).`);
      }
    } catch (err) {
      if (err instanceof MessageSendError) {
        refresh(quoteId);
        return actionError("L'email n'est pas parti : service d'envoi indisponible ou pas encore configuré. Réessayez plus tard, ou envoyez le PDF vous-même.");
      }
      const known = decisionError(err);
      if (known) return known;
      throw err;
    }
  });
}
