import "server-only";
import { and, asc, eq, gte, isNotNull, lt } from "drizzle-orm";
import { leads, quotes } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { wallClockInTimeZone, zonedMidnightToUtc } from "@/lib/ai/month";
import { LOSS_REASONS, type LossReason } from "@/lib/domain";
import { getSetting } from "@/lib/settings";

/**
 * Rapport mensuel des écarts de prix (SPEC « Agent 2 », apprentissage) : pour chaque devis
 * validé dans le mois, le montant calculé par la grille et le montant final ; les motifs de
 * perte ; des propositions de changement de grille calculées par le CODE (jamais par l'IA), en
 * pourcentage, que seul le propriétaire applique (Réglages > Grille tarifaire).
 *
 * Mois = mois de VALIDATION du devis (fuseau des réglages) ; pertes = demandes passées
 * « perdu » dans le mois (`closed_at`).
 */

/** Minimum de devis d'un même service avant de proposer un changement de grille. */
export const GAP_MIN_SAMPLES = 3;
/** Écart médian (en points de base) à partir duquel une proposition est faite : 5 %. */
export const GAP_PROPOSAL_THRESHOLD_BP = 500;
/** Part minimale des pertes « prix » pour signaler la grille : 40 %. */
export const PRICE_LOSS_SHARE = 0.4;

export type GapQuote = {
  quoteId: string;
  leadId: string;
  number: string;
  service: string | null;
  validatedAt: Date;
  computedHtCents: number;
  finalHtCents: number;
  /** Écart signé (final − calculé) en points de base du calculé ; positif = à la hausse. */
  deviationBp: number;
  modified: boolean;
  belowCost: boolean;
  reason: string | null;
};

export type ServiceGap = {
  service: string | null;
  count: number;
  modified: number;
  up: number;
  down: number;
  /** Médiane des écarts signés de TOUS les devis du service (non modifiés = 0). */
  medianDeviationBp: number;
};

export type GridProposal =
  | { kind: "service"; service: string | null; direction: "hausse" | "baisse"; count: number; sameDirection: number; medianDeviationBp: number }
  | { kind: "pertes_prix"; lost: number; priceLosses: number };

export type PriceGapReport = {
  month: string;
  timeZone: string;
  quotes: GapQuote[];
  totals: { count: number; modified: number; belowCost: number; computedHtCents: number; finalHtCents: number; meanAbsDeviationBp: number | null };
  byService: ServiceGap[];
  losses: { total: number; byReason: Record<LossReason, number> };
  proposals: GridProposal[];
};

export function signedDeviationBp(computedHtCents: number, finalHtCents: number): number {
  if (computedHtCents <= 0) return finalHtCents === computedHtCents ? 0 : 10_000;
  return Math.round(((finalHtCents - computedHtCents) * 10_000) / computedHtCents);
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** « AAAA-MM » valide, sinon null. */
export function parseMonthKey(value: unknown): string | null {
  const v = Array.isArray(value) ? value[0] : value;
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})$/.exec(v);
  if (!m) return null;
  const month = Number(m[2]);
  return month >= 1 && month <= 12 ? v : null;
}

/** Mois civil précédent celui de `now` dans le fuseau (le rapport du 1er porte sur lui). */
export function previousMonthKey(now: Date, timeZone: string): string {
  const { year, month } = wallClockInTimeZone(now, timeZone);
  const index = year * 12 + (month - 1) - 1;
  return `${Math.floor(index / 12)}-${pad2((index % 12) + 1)}`;
}

/** Mois en cours dans le fuseau. */
export function currentMonthKey(now: Date, timeZone: string): string {
  const { year, month } = wallClockInTimeZone(now, timeZone);
  return `${year}-${pad2(month)}`;
}

export function monthBounds(month: string, timeZone: string): { from: Date; to: Date } {
  const [y, m] = month.split("-").map(Number);
  const next = y * 12 + m; // index du mois suivant (base 0)
  return {
    from: zonedMidnightToUtc(y, m, 1, timeZone),
    to: zonedMidnightToUtc(Math.floor(next / 12), (next % 12) + 1, 1, timeZone),
  };
}

/** Propositions par le code : un service modifié souvent dans le même sens, ou des pertes « prix ». */
export function buildProposals(byService: readonly ServiceGap[], losses: PriceGapReport["losses"]): GridProposal[] {
  const proposals: GridProposal[] = [];
  for (const s of byService) {
    if (s.count < GAP_MIN_SAMPLES || Math.abs(s.medianDeviationBp) < GAP_PROPOSAL_THRESHOLD_BP) continue;
    const direction = s.medianDeviationBp > 0 ? "hausse" : "baisse";
    const sameDirection = direction === "hausse" ? s.up : s.down;
    proposals.push({ kind: "service", service: s.service, direction, count: s.count, sameDirection, medianDeviationBp: s.medianDeviationBp });
  }
  const priceLosses = losses.byReason.prix;
  if (priceLosses >= GAP_MIN_SAMPLES && priceLosses / losses.total >= PRICE_LOSS_SHARE) {
    proposals.push({ kind: "pertes_prix", lost: losses.total, priceLosses });
  }
  return proposals;
}

export async function loadPriceGapReport(db: DbOrTx, month: string): Promise<PriceGapReport> {
  const { fuseau: timeZone } = await getSetting(db, "horaires");
  const { from, to } = monthBounds(month, timeZone);

  const rows = await db
    .select({
      quoteId: quotes.id,
      leadId: quotes.leadId,
      number: quotes.number,
      service: leads.service,
      validatedAt: quotes.validatedAt,
      computedHtCents: quotes.computedHtCents,
      finalHtCents: quotes.finalHtCents,
      totalHtCents: quotes.totalHtCents,
      belowCost: quotes.belowCost,
      reason: quotes.modificationReason,
    })
    .from(quotes)
    .innerJoin(leads, eq(leads.id, quotes.leadId))
    .where(and(isNotNull(quotes.number), isNotNull(quotes.computedHtCents), gte(quotes.validatedAt, from), lt(quotes.validatedAt, to)))
    .orderBy(asc(quotes.validatedAt));

  const gapQuotes: GapQuote[] = [];
  for (const r of rows) {
    const computed = r.computedHtCents;
    const final = r.finalHtCents ?? r.totalHtCents;
    if (computed === null || final === null || !r.number || !r.validatedAt) continue;
    gapQuotes.push({
      quoteId: r.quoteId,
      leadId: r.leadId,
      number: r.number,
      service: r.service,
      validatedAt: r.validatedAt,
      computedHtCents: computed,
      finalHtCents: final,
      deviationBp: signedDeviationBp(computed, final),
      modified: final !== computed,
      belowCost: r.belowCost,
      reason: r.reason,
    });
  }

  const groups = new Map<string, GapQuote[]>();
  for (const q of gapQuotes) {
    const key = q.service ?? "";
    groups.set(key, [...(groups.get(key) ?? []), q]);
  }
  const byService: ServiceGap[] = [...groups.entries()]
    .map(([key, qs]) => ({
      service: key || null,
      count: qs.length,
      modified: qs.filter((q) => q.modified).length,
      up: qs.filter((q) => q.deviationBp > 0).length,
      down: qs.filter((q) => q.deviationBp < 0).length,
      medianDeviationBp: median(qs.map((q) => q.deviationBp)),
    }))
    .sort((a, b) => b.count - a.count || (a.service ?? "").localeCompare(b.service ?? ""));

  const lostRows = await db
    .select({ reason: leads.lossReason })
    .from(leads)
    .where(and(eq(leads.status, "perdu"), gte(leads.closedAt, from), lt(leads.closedAt, to)));
  const byReason = Object.fromEntries(LOSS_REASONS.map((r) => [r, 0])) as Record<LossReason, number>;
  for (const l of lostRows) byReason[l.reason ?? "autre"] += 1;
  const losses = { total: lostRows.length, byReason };

  const computedHtCents = gapQuotes.reduce((sum, q) => sum + q.computedHtCents, 0);
  const finalHtCents = gapQuotes.reduce((sum, q) => sum + q.finalHtCents, 0);
  return {
    month,
    timeZone,
    quotes: gapQuotes,
    totals: {
      count: gapQuotes.length,
      modified: gapQuotes.filter((q) => q.modified).length,
      belowCost: gapQuotes.filter((q) => q.belowCost).length,
      computedHtCents,
      finalHtCents,
      meanAbsDeviationBp: gapQuotes.length ? Math.round(gapQuotes.reduce((sum, q) => sum + Math.abs(q.deviationBp), 0) / gapQuotes.length) : null,
    },
    byService,
    losses,
    proposals: buildProposals(byService, losses),
  };
}
