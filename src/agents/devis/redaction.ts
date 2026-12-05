/**
 * Étape 2 de l'agent 2 : rédaction du descriptif et du message d'accompagnement par l'IA
 * (`ia.modeleRedaction`), à partir du pré-devis du moteur. Les montants cités sont contrôlés par
 * le schéma de sortie (voir prompt.ts) : un texte non conforme n'est jamais enregistré.
 *
 * Un échec de rédaction ne bloque pas le devis : il part quand même en validation, sans texte,
 * et l'équipe rédige (les montants, eux, ne dépendent jamais de l'IA).
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { hasLeadEvent } from "@/agents/collecte/journal";
import { contacts, leads, quotes, type Quote } from "@/db/schema";
import { callStructured } from "@/lib/ai";
import { SERVICES, WINDOW_PLACE_LABELS, isServiceKey, isWindowPlace, type ContactType } from "@/lib/domain";
import { formatEuros } from "@/lib/pricing";
import { getSetting } from "@/lib/settings";
import { allowedAmountsCents } from "./amounts";
import { DEVIS_EVENT_TYPES, recordDevisEventOnce } from "./journal";
import { REDACTION_PROMPT_VERSION, REDACTION_SYSTEM_PROMPT, buildRedactionUserContent, redactionSchema, type RedactionFacts } from "./prompt";
import { DEVIS_AGENT, type DevisDeps, type RedactionResult } from "./types";

export const REDACTION_STEP = "redaction";

const LineSchema = z.object({
  label: z.string(),
  quantity: z.number().nullable(),
  unitPriceCents: z.number().int().nullable(),
  amountCents: z.number().int(),
});

/** Résultat du moteur enregistré avec le devis (`quotes.inputs.resultat`), relu et vérifié. */
const StoredResultSchema = z.discriminatedUnion("kind", [
  z.looseObject({
    kind: z.literal("devis"),
    lines: z.array(LineSchema),
    totalHtCents: z.number().int(),
    vatCents: z.number().int(),
    totalTtcCents: z.number().int(),
    vatRateBp: z.number().int().nullable(),
    vatMention: z.string().nullable(),
    taxCredit: z.object({ creditCents: z.number().int(), resteAChargeCents: z.number().int(), mention: z.string() }).nullable(),
  }),
  z.looseObject({
    kind: z.literal("visite"),
    reasons: z.array(z.object({ code: z.string(), detail: z.string() })),
  }),
]);

const StoredInputsSchema = z.looseObject({
  entree: z.looseObject({ details: z.looseObject({ lieu: z.string() }).optional() }).optional(),
  resultat: StoredResultSchema,
});

/**
 * Raisons d'une visite, dites au client sans détail interne (« aucune grille réglée » ne le
 * regarde pas).
 */
const VISIT_REASON_FOR_CLIENT: Record<string, string> = {
  hauteur_sur_visite: "l'accès en hauteur est à évaluer sur place",
  veranda_sur_visite: "la véranda est à évaluer sur place",
  trop_de_vitres: "l'importance du chantier demande une visite",
};
const VISIT_REASON_DEFAULT = "quelques éléments sont à voir sur place pour chiffrer au plus juste";

function clientele(type: ContactType | null): "particulier" | "professionnel" | "non précisé" {
  if (type === "particulier") return "particulier";
  if (type === "pro") return "professionnel";
  return "non précisé";
}

/** Pré-devis présenté au modèle (textes et montants formatés par le code). */
export function redactionFacts(
  quote: Pick<Quote, "inputs">,
  ctx: { service: string | null; contactType: ContactType | null; validiteJours: number },
): { facts: RedactionFacts; allowed: Set<number> } {
  const inputs = StoredInputsSchema.parse(quote.inputs);
  const result = inputs.resultat;
  const place = inputs.entree?.details?.lieu;
  const common = {
    prestation: ctx.service && isServiceKey(ctx.service) ? SERVICES[ctx.service].label : "Lavage de vitres",
    lieu: isWindowPlace(place) ? WINDOW_PLACE_LABELS[place] : null,
    clientele: clientele(ctx.contactType),
  };
  if (result.kind === "visite") {
    const raisons = [...new Set(result.reasons.map((r) => VISIT_REASON_FOR_CLIENT[r.code] ?? VISIT_REASON_DEFAULT))];
    return { facts: { type: "visite", ...common, raisons }, allowed: allowedAmountsCents(null) };
  }
  return {
    facts: {
      type: "devis",
      ...common,
      lignes: result.lines.map((l) => ({
        libelle: l.label,
        quantite: l.quantity,
        prixUnitaire: l.unitPriceCents === null ? null : formatEuros(l.unitPriceCents),
        montant: formatEuros(l.amountCents),
      })),
      totalHt: formatEuros(result.totalHtCents),
      tva: result.vatRateBp === null ? null : formatEuros(result.vatCents),
      mentionTva: result.vatMention,
      totalTtc: formatEuros(result.totalTtcCents),
      creditImpot: result.taxCredit
        ? { montant: formatEuros(result.taxCredit.creditCents), resteACharge: formatEuros(result.taxCredit.resteAChargeCents), mention: result.taxCredit.mention }
        : null,
      validiteJours: ctx.validiteJours,
    },
    allowed: allowedAmountsCents(result),
  };
}

export async function writeQuoteTextStep(deps: Pick<DevisDeps, "db" | "llm" | "now">, quoteId: string): Promise<RedactionResult> {
  const { db } = deps;
  const [row] = await db
    .select({ quote: quotes, service: leads.service, contactType: contacts.type })
    .from(quotes)
    .innerJoin(leads, eq(leads.id, quotes.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(quotes.id, quoteId))
    .limit(1);
  if (!row) throw new Error(`Devis introuvable : ${quoteId}`);
  const { quote } = row;

  // Déjà rédigé, déjà soumis, ou rédaction déjà abandonnée : rien à refaire (étape rejouée).
  if (quote.status !== "brouillon" || quote.description !== null || quote.coverMessage !== null) return { status: "deja_fait" };
  if (await hasLeadEvent(db, quote.leadId, DEVIS_EVENT_TYPES.redactionEchec, `quote:${quote.id}`)) return { status: "deja_fait" };

  const [devis, ia] = await Promise.all([getSetting(db, "devis"), getSetting(db, "ia")]);
  const { facts, allowed } = redactionFacts(quote, { service: row.service, contactType: row.contactType, validiteJours: devis.validiteJours });

  const result = await callStructured(
    { db, llm: deps.llm, now: deps.now },
    {
      agent: DEVIS_AGENT,
      step: REDACTION_STEP,
      leadId: quote.leadId,
      model: ia.modeleRedaction,
      system: REDACTION_SYSTEM_PROMPT,
      userContent: buildRedactionUserContent(facts),
      schema: redactionSchema(allowed),
      effort: "low",
      logInput: { prompt: REDACTION_PROMPT_VERSION, quoteId: quote.id, preDevis: facts },
    },
  );

  if (!result.ok) {
    await recordDevisEventOnce(db, {
      leadId: quote.leadId,
      type: DEVIS_EVENT_TYPES.redactionEchec,
      ref: `quote:${quote.id}`,
      data: { quoteId: quote.id, motif: result.reason, runId: result.runId ?? null },
    });
    return { status: result.reason };
  }

  // Écrit seulement si rien ne l'a été entre-temps (aucune réécriture d'un texte existant).
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(quotes).where(eq(quotes.id, quote.id)).limit(1).for("update");
    if (!current || current.status !== "brouillon" || current.description !== null || current.coverMessage !== null) return;
    await tx
      .update(quotes)
      .set({ description: result.data.descriptif, coverMessage: result.data.message, updatedAt: deps.now() })
      .where(eq(quotes.id, quote.id));
    await recordDevisEventOnce(tx, {
      leadId: quote.leadId,
      type: DEVIS_EVENT_TYPES.redige,
      ref: `quote:${quote.id}`,
      data: { quoteId: quote.id, runId: result.runId, prompt: REDACTION_PROMPT_VERSION },
    });
  });
  return { status: "ok" };
}
