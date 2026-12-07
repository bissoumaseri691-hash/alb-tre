/**
 * Affichage d'un devis enregistré (`quotes`) sur la fiche de la demande : montants du moteur
 * formatés, alertes (sous le coût, visite nécessaire), hypothèses, textes rédigés. Fonction pure.
 */
import { z } from "zod";
import type { Quote } from "@/db/schema";
import { formatEuros, formatPercent } from "@/lib/pricing/money";
import { readContractDocument } from "@/lib/quotes/contract";
import { QUOTE_STATUS_LABELS, formatMinutes } from "./format";

export type QuoteLineView = { label: string; detail: string | null; amount: string };

export type QuoteView = {
  id: string;
  version: number;
  /** Numéro attribué à la validation (« D2026-0001 »). */
  number: string | null;
  /** Contrat d'entretien figé à la validation (passages réguliers) : PDF téléchargeable. */
  hasContract: boolean;
  /** Modifié par une personne avant validation (montant final différent du montant calculé). */
  modified: boolean;
  status: Quote["status"];
  statusLabel: string;
  needsVisit: boolean;
  belowCost: boolean;
  lines: QuoteLineView[];
  totalHt: string | null;
  /** « TVA (20 %) » et montant ; null en franchise ou pour une visite. */
  vat: { label: string; amount: string } | null;
  totalTtc: string | null;
  vatMention: string | null;
  afterTaxCredit: string | null;
  /** « 1 h 20 · 1 personne ». */
  workTime: string | null;
  /** Raisons d'une visite (détail interne, pour l'équipe). */
  visitReasons: string[];
  /** Hypothèses faites pour calculer (à vérifier avant de valider). */
  assumptions: string[];
  /** Offre de bienvenue sur un passage régulier : mention des passages suivants (imprimée sur le devis). */
  followingPassages: string | null;
  description: string | null;
  coverMessage: string | null;
  createdAt: Date;
};

const ResultSchema = z.looseObject({
  kind: z.enum(["devis", "visite"]),
  vatMention: z.string().nullish(),
  taxCredit: z.object({ resteAChargeCents: z.number().int() }).nullish(),
  followingPassages: z.object({ mention: z.string() }).nullish(),
  onSiteMinutes: z.number().nullish(),
  reasons: z.array(z.object({ detail: z.string() })).optional(),
  assumptions: z.array(z.string()).optional(),
});

const LineSchema = z.object({
  label: z.string(),
  quantity: z.number().nullable(),
  unitPriceCents: z.number().int().nullable(),
  amountCents: z.number().int(),
});

function storedResult(inputs: unknown) {
  const parsed = z.looseObject({ resultat: ResultSchema }).safeParse(inputs);
  return parsed.success ? parsed.data.resultat : null;
}

export function toQuoteView(quote: Quote): QuoteView {
  const result = storedResult(quote.inputs);
  const lines = z.array(LineSchema).catch([]).parse(quote.lines);
  const money = (cents: number | null) => (cents === null ? null : formatEuros(cents));
  const people = quote.agentsCount ?? 1;
  const onSite = result?.onSiteMinutes ?? null;
  return {
    id: quote.id,
    version: quote.version,
    number: quote.number,
    hasContract: quote.number !== null && readContractDocument(quote) !== null,
    modified: quote.finalHtCents !== null && quote.computedHtCents !== null && quote.finalHtCents !== quote.computedHtCents,
    status: quote.status,
    statusLabel: QUOTE_STATUS_LABELS[quote.status],
    needsVisit: quote.needsVisit,
    belowCost: quote.belowCost,
    lines: lines.map((l) => ({
      label: l.label,
      detail: l.quantity !== null && l.unitPriceCents !== null ? `${l.quantity} × ${formatEuros(l.unitPriceCents)}` : null,
      amount: formatEuros(l.amountCents),
    })),
    totalHt: money(quote.totalHtCents),
    vat: quote.vatRateBp !== null && quote.vatCents !== null ? { label: `TVA (${formatPercent(quote.vatRateBp)})`, amount: formatEuros(quote.vatCents) } : null,
    totalTtc: money(quote.totalTtcCents),
    vatMention: result?.vatMention ?? null,
    // Le crédit d'impôt du moteur ne vaut plus pour un montant modifié à la main.
    afterTaxCredit:
      result?.taxCredit && !(quote.finalHtCents !== null && quote.finalHtCents !== quote.computedHtCents)
        ? formatEuros(result.taxCredit.resteAChargeCents)
        : null,
    workTime:
      quote.estimatedMinutes === null
        ? null
        : `${formatMinutes(quote.estimatedMinutes)} · ${people > 1 ? `${people} personnes${onSite ? `, ${formatMinutes(onSite)} sur place` : ""}` : "1 personne"}`,
    visitReasons: result?.kind === "visite" ? (result.reasons ?? []).map((r) => r.detail) : [],
    assumptions: result?.assumptions ?? [],
    // Comme le crédit d'impôt : ne vaut plus pour un montant modifié à la main.
    followingPassages:
      result?.followingPassages && !(quote.finalHtCents !== null && quote.finalHtCents !== quote.computedHtCents) ? result.followingPassages.mention : null,
    description: quote.description,
    coverMessage: quote.coverMessage,
    createdAt: quote.createdAt,
  };
}
