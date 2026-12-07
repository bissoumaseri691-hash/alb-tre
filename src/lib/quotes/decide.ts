/**
 * Décision humaine sur un pré-devis (SPEC « Agent 2 — Validation ») : Valider, Modifier ligne par
 * ligne (motif obligatoire au-delà de 10 % d'écart avec le montant calculé), Refuser (motif).
 *
 * Chaque décision est UNE transaction : devis verrouillé (il doit être « à valider »), numéro
 * continu attribué à la validation, entrée de la file « À valider » tranchée, demande passée en
 * « devis validé » (ou rendue « qualifiée » après un refus), historique. Rien ne part chez le
 * client ici : l'envoi (PDF) vient après, en 2d. Le rôle est vérifié par l'action appelante
 * (`approvals:decide`).
 */
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { approvals, leads, quotes, users, type Quote } from "@/db/schema";
import type { Db, DbOrTx } from "@/db/types";
import { changeLeadStatus, recordLeadEvent } from "@/lib/crm";
import { isUuid } from "@/lib/crm/utils";
import { MODIFICATION_REASON_THRESHOLD_BP, deviationBp, totalsFromLines } from "./math";
import { freezeContractDocument } from "./contract";
import { freezeQuoteDocument } from "./document";
import { takeNextQuoteNumber } from "./numbering";

export class QuoteNotFoundError extends Error {
  constructor(id: string) {
    super(`Devis introuvable : ${id}`);
    this.name = "QuoteNotFoundError";
  }
}

/** Décision impossible ; le message est affiché tel quel (français, sans détail technique). */
export class QuoteDecisionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuoteDecisionError";
  }
}

export const QUOTE_TEXT_MAX = 3_000;
/** Message d'accompagnement : repris dans l'email d'envoi (variable limitée à 2 000 caractères). */
export const QUOTE_MESSAGE_MAX = 2_000;
export const QUOTE_LINES_MAX = 30;

export const QUOTE_EVENT_TYPES = {
  valide: "devis_valide",
  modifie: "devis_modifie",
  refuse: "devis_refuse",
} as const;

export type QuoteLineInput = {
  label: string;
  amountCents: number;
  /** Repris de la ligne du moteur quand le montant n'a pas changé (détail « 6 × 10,00 € »). */
  code?: string | null;
  quantity?: number | null;
  unitPriceCents?: number | null;
};

const LineSchema = z.object({
  label: z.string().trim().min(1, "Chaque ligne doit avoir un libellé.").max(200, "Libellé trop long (200 caractères au plus)."),
  amountCents: z.number().int("Montant invalide.").min(-10_000_000).max(10_000_000),
  code: z.string().max(60).nullish(),
  quantity: z.number().nullish(),
  unitPriceCents: z.number().int().nullish(),
});

const ModifySchema = z.object({
  lines: z.array(LineSchema).min(1, "Il faut au moins une ligne.").max(QUOTE_LINES_MAX, `${QUOTE_LINES_MAX} lignes au plus.`),
  reason: z.string().trim().max(2_000, "Motif trop long.").nullish(),
  description: z.string().trim().max(QUOTE_TEXT_MAX, "Descriptif trop long.").nullish(),
  coverMessage: z.string().trim().max(QUOTE_MESSAGE_MAX, "Message trop long (2 000 caractères au plus).").nullish(),
});

type DecisionBase = { quoteId: string; userId: string; now?: Date };

async function lockPendingQuote(tx: DbOrTx, quoteId: string, userId: string): Promise<Quote> {
  if (!isUuid(quoteId)) throw new QuoteNotFoundError(quoteId);
  if (!isUuid(userId)) throw new QuoteDecisionError("Utilisateur invalide : la décision ne peut pas être enregistrée.");
  const [quote] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).limit(1).for("update");
  if (!quote) throw new QuoteNotFoundError(quoteId);
  if (quote.status !== "a_valider") throw new QuoteDecisionError("Ce devis a déjà été traité (par vous ou quelqu'un d'autre).");
  const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw new QuoteDecisionError("Utilisateur inconnu : la décision ne peut pas être enregistrée.");
  return quote;
}

/** Tranche l'entrée « À valider » du devis (s'il y en a une en attente). */
async function closeApproval(
  tx: DbOrTx,
  quoteId: string,
  p: { status: "valide" | "modifie" | "refuse"; userId: string; comment: string | null; now: Date },
): Promise<void> {
  await tx
    .update(approvals)
    .set({ status: p.status, decidedBy: p.userId, decidedAt: p.now, comment: p.comment, updatedAt: p.now })
    .where(and(eq(approvals.objectType, "quote"), eq(approvals.objectId, quoteId), eq(approvals.status, "en_attente")));
}

/**
 * Après validation : la demande passe en « devis validé » (appel à faire) et revient à la
 * personne qui a validé si elle n'était assignée à personne (la tâche « appeler le client »).
 * Une demande déjà déplacée par quelqu'un garde son statut.
 */
async function markLeadValidated(tx: DbOrTx, leadId: string, userId: string, now: Date): Promise<void> {
  const [lead] = await tx.select({ status: leads.status }).from(leads).where(eq(leads.id, leadId)).limit(1).for("update");
  if (lead?.status === "devis_a_valider") {
    await changeLeadStatus(tx, { leadId, to: "devis_valide", actorType: "humain", actorId: userId, now });
  }
  await tx.update(leads).set({ assignedTo: userId }).where(and(eq(leads.id, leadId), isNull(leads.assignedTo)));
}

/** Valider tel quel. Devis chiffré : numéro attribué. Visite nécessaire : visite à proposer, sans numéro. */
export async function validateQuote(db: Db, input: DecisionBase): Promise<{ number: string | null }> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const quote = await lockPendingQuote(tx, input.quoteId, input.userId);
    const number = quote.needsVisit ? null : await takeNextQuoteNumber(tx, now);
    await tx
      .update(quotes)
      .set({ status: "valide", number, finalHtCents: quote.totalHtCents, validatedBy: input.userId, validatedAt: now, updatedAt: now })
      .where(eq(quotes.id, quote.id));
    // Contenu du PDF figé avec le numéro (même transaction), et le contrat s'il y a des passages réguliers.
    if (number) await freezeContractDocument(tx, quote.id, await freezeQuoteDocument(tx, quote.id, now));
    await closeApproval(tx, quote.id, { status: "valide", userId: input.userId, comment: null, now });
    await recordLeadEvent(tx, {
      leadId: quote.leadId,
      type: QUOTE_EVENT_TYPES.valide,
      data: { quoteId: quote.id, version: quote.version, numero: number, finalHtCents: quote.totalHtCents, visite: quote.needsVisit },
      actorType: "humain",
      actorId: input.userId,
    });
    await markLeadValidated(tx, quote.leadId, input.userId, now);
    return { number };
  });
}

/**
 * Modifier ligne par ligne puis valider. Les totaux sont recalculés par le code (somme des lignes,
 * TVA au taux du devis) ; le montant calculé par le moteur reste dans `computed_ht_cents` et les
 * lignes d'origine dans `inputs.resultat` : l'écart est gardé pour le rapport mensuel.
 */
export async function modifyAndValidateQuote(
  db: Db,
  input: DecisionBase & { lines: QuoteLineInput[]; reason?: string | null; description?: string | null; coverMessage?: string | null },
): Promise<{ number: string; deviationBp: number }> {
  const parsed = ModifySchema.safeParse(input);
  if (!parsed.success) throw new QuoteDecisionError(parsed.error.issues[0]?.message ?? "Modification invalide.");
  const data = parsed.data;
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const quote = await lockPendingQuote(tx, input.quoteId, input.userId);
    if (quote.needsVisit || quote.computedHtCents === null) {
      throw new QuoteDecisionError("Ce pré-devis demande une visite : il n'a pas de montant à modifier. Validez la visite ou refusez-le.");
    }
    const totals = totalsFromLines(data.lines, quote.vatRateBp);
    if (totals.totalHtCents <= 0) throw new QuoteDecisionError("Le total HT doit être supérieur à zéro.");
    const deviation = deviationBp(quote.computedHtCents, totals.totalHtCents);
    const reason = data.reason ?? null;
    if (deviation > MODIFICATION_REASON_THRESHOLD_BP && (!reason || reason.length < 5)) {
      throw new QuoteDecisionError("L'écart avec le montant calculé dépasse 10 % : indiquez le motif de la modification.");
    }
    const lines = data.lines.map((l, i) => ({
      code: l.code ?? `manuel-${i + 1}`,
      label: l.label,
      quantity: l.quantity ?? null,
      unitPriceCents: l.unitPriceCents ?? null,
      amountCents: l.amountCents,
    }));
    const number = await takeNextQuoteNumber(tx, now);
    await tx
      .update(quotes)
      .set({
        status: "valide",
        number,
        lines,
        ...totals,
        finalHtCents: totals.totalHtCents,
        modificationReason: reason,
        description: data.description === undefined ? quote.description : data.description || null,
        coverMessage: data.coverMessage === undefined ? quote.coverMessage : data.coverMessage || null,
        validatedBy: input.userId,
        validatedAt: now,
        updatedAt: now,
      })
      .where(eq(quotes.id, quote.id));
    await freezeContractDocument(tx, quote.id, await freezeQuoteDocument(tx, quote.id, now));
    await closeApproval(tx, quote.id, { status: "modifie", userId: input.userId, comment: reason, now });
    await recordLeadEvent(tx, {
      leadId: quote.leadId,
      type: QUOTE_EVENT_TYPES.modifie,
      data: { quoteId: quote.id, numero: number, computedHtCents: quote.computedHtCents, finalHtCents: totals.totalHtCents, ecartBp: deviation, motif: reason },
      actorType: "humain",
      actorId: input.userId,
    });
    await markLeadValidated(tx, quote.leadId, input.userId, now);
    return { number, deviationBp: deviation };
  });
}

/**
 * Refuser (motif obligatoire). La demande redevient « qualifiée » : l'équipe fait le devis
 * elle-même, ou demande un nouveau calcul après avoir corrigé la fiche (`recalculate`, lancé par
 * l'action appelante : nouvel événement « lead qualifié »).
 */
export async function refuseQuote(db: Db, input: DecisionBase & { reason: string; recalculate?: boolean }): Promise<{ leadId: string }> {
  const reason = (input.reason ?? "").trim();
  if (reason.length < 3) throw new QuoteDecisionError("Indiquez pourquoi vous refusez ce pré-devis.");
  if (reason.length > 2_000) throw new QuoteDecisionError("Motif trop long.");
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const quote = await lockPendingQuote(tx, input.quoteId, input.userId);
    await tx.update(quotes).set({ status: "refuse", updatedAt: now }).where(eq(quotes.id, quote.id));
    await closeApproval(tx, quote.id, { status: "refuse", userId: input.userId, comment: reason, now });
    await recordLeadEvent(tx, {
      leadId: quote.leadId,
      type: QUOTE_EVENT_TYPES.refuse,
      data: { quoteId: quote.id, version: quote.version, motif: reason, recalcul: Boolean(input.recalculate) },
      actorType: "humain",
      actorId: input.userId,
    });
    const [lead] = await tx.select({ status: leads.status }).from(leads).where(eq(leads.id, quote.leadId)).limit(1).for("update");
    if (lead?.status === "devis_a_valider") {
      await changeLeadStatus(tx, { leadId: quote.leadId, to: "qualifie", actorType: "humain", actorId: input.userId, now });
    }
    return { leadId: quote.leadId };
  });
}
