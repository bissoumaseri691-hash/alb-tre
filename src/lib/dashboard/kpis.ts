import "server-only";
import { and, gte, lt, sql, type SQL } from "drizzle-orm";
import { adSnapshots, leads } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { wallClockInTimeZone, zonedMidnightToUtc } from "@/lib/ai/month";
import { LEAD_SOURCES, REJECTION_REASONS, type LeadSource, type RejectionReason } from "@/lib/domain";
import { getSetting } from "@/lib/settings";

/**
 * Indicateurs (SPEC « Tableau de bord » 5) : par source et par mois de RÉCEPTION, sur les six
 * derniers mois civils (fuseau des réglages, « Europe/Paris » par défaut).
 *
 * Chaque demande est comptée dans le mois où elle est arrivée (cohorte) : « qualifiées » = les
 * demandes de ce mois qui ont été qualifiées, même plus tard. Les médianes ne s'additionnent
 * pas : les totaux par mois, par source et généraux sont calculés par Postgres (`grouping sets`),
 * jamais recomposés à partir des cases.
 *
 * Écran réservé au propriétaire (`leads:view_all`) : les chiffres portent sur toutes les
 * demandes, y compris celles qu'un employé ne voit pas.
 */

/** Nombre de mois affichés, mois en cours compris. */
export const KPI_MONTHS = 6;

/** Objectif de la SPEC : première réponse en moins de 5 minutes. */
export const RESPONSE_TARGET_SECONDS = 5 * 60;

export type KpiRow = {
  received: number;
  qualified: number;
  /** Complément demandé (ou statut « à compléter ») : la demande était incomplète. */
  toComplete: number;
  rejected: number;
  rejectedByReason: Record<RejectionReason, number>;
  /** Qualifiées / reçues ; `null` sans demande. */
  qualificationRate: number | null;
  /** Demandes dont la première réponse est partie (délai mesurable). */
  responded: number;
  avgResponseSeconds: number | null;
  medianResponseSeconds: number | null;
  /** Part des réponses parties en moins de 5 minutes ; `null` sans réponse. */
  underTargetShare: number | null;
  /** Demandes ayant au moins un devis validé (numéroté). */
  quoted: number;
  signed: number;
  lost: number;
  /** Chiffre d'affaires HT des demandes signées : montant final de leur dernier devis numéroté (centimes). */
  signedHtCents: number;
  /** Part des demandes avec devis qui sont signées ; `null` sans devis. */
  signatureRate: number | null;
};

export type KpiReport = {
  timeZone: string;
  /** Mois « AAAA-MM », du plus récent au plus ancien. */
  months: string[];
  /** Sources ayant au moins une demande sur la période, dans l'ordre du domaine. */
  sources: LeadSource[];
  /** Case mois × source : clé `cellKey(mois, source)`. */
  cells: Record<string, KpiRow>;
  byMonth: Record<string, KpiRow>;
  bySource: Partial<Record<LeadSource, KpiRow>>;
  total: KpiRow;
  /** Début (inclus) et fin (exclue) de la période. */
  from: Date;
  to: Date;
};

export function cellKey(month: string, source: LeadSource): string {
  return `${month}|${source}`;
}

export function emptyKpiRow(): KpiRow {
  return {
    received: 0,
    qualified: 0,
    toComplete: 0,
    rejected: 0,
    rejectedByReason: Object.fromEntries(REJECTION_REASONS.map((r) => [r, 0])) as Record<RejectionReason, number>,
    qualificationRate: null,
    responded: 0,
    avgResponseSeconds: null,
    medianResponseSeconds: null,
    underTargetShare: null,
    quoted: 0,
    signed: 0,
    lost: 0,
    signedHtCents: 0,
    signatureRate: null,
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Les `count` derniers mois civils (mois en cours compris) dans le fuseau, du plus récent au
 * plus ancien, avec le début du plus ancien et la fin du mois en cours.
 */
export function kpiPeriod(now: Date, timeZone: string, count: number = KPI_MONTHS): { months: string[]; from: Date; to: Date } {
  const { year, month } = wallClockInTimeZone(now, timeZone);
  const months: string[] = [];
  for (let i = 0; i < count; i++) {
    const index = year * 12 + (month - 1) - i;
    months.push(`${Math.floor(index / 12)}-${pad2((index % 12) + 1)}`);
  }
  const oldest = year * 12 + (month - 1) - (count - 1);
  const from = zonedMidnightToUtc(Math.floor(oldest / 12), (oldest % 12) + 1, 1, timeZone);
  const next = year * 12 + month;
  const to = zonedMidnightToUtc(Math.floor(next / 12), (next % 12) + 1, 1, timeZone);
  return { months, from, to };
}

/** Nombre lu depuis Postgres (`bigint` et `numeric` arrivent parfois en texte). */
function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

type RawRow = {
  month: string | null;
  source: string | null;
  received: unknown;
  qualified: unknown;
  toComplete: unknown;
  rejected: unknown;
  responded: unknown;
  avgDelay: unknown;
  medianDelay: unknown;
  underTarget: unknown;
  quoted: unknown;
  signed: unknown;
  lost: unknown;
  signedHt: unknown;
  signedQuoted: unknown;
} & Record<`r_${RejectionReason}`, unknown>;

/** Ligne SQL -> indicateurs (taux calculés ici, en flottant : ce ne sont pas des montants). */
export function toKpiRow(raw: Omit<RawRow, "month" | "source">): KpiRow {
  const received = num(raw.received);
  const qualified = num(raw.qualified);
  const responded = num(raw.responded);
  const underTarget = num(raw.underTarget);
  const quoted = num(raw.quoted);
  const signed = num(raw.signed);
  return {
    received,
    qualified,
    toComplete: num(raw.toComplete),
    rejected: num(raw.rejected),
    rejectedByReason: Object.fromEntries(REJECTION_REASONS.map((r) => [r, num(raw[`r_${r}`])])) as Record<RejectionReason, number>,
    qualificationRate: received > 0 ? qualified / received : null,
    responded,
    avgResponseSeconds: responded > 0 ? numOrNull(raw.avgDelay) : null,
    medianResponseSeconds: responded > 0 ? numOrNull(raw.medianDelay) : null,
    underTargetShare: responded > 0 ? underTarget / responded : null,
    quoted,
    signed,
    lost: num(raw.lost),
    signedHtCents: Math.round(num(raw.signedHt)),
    signatureRate: quoted > 0 ? num(raw.signedQuoted) / quoted : null,
  };
}

function isLeadSource(value: unknown): value is LeadSource {
  return typeof value === "string" && (LEAD_SOURCES as readonly string[]).includes(value);
}

/** Calcule les indicateurs des six derniers mois. */
export async function loadKpiReport(db: DbOrTx, now: Date = new Date()): Promise<KpiReport> {
  const { fuseau: timeZone } = await getSetting(db, "horaires");
  const { months, from, to } = kpiPeriod(now, timeZone);

  // Sous-requête : une ligne par demande de la période, avec son mois local et son délai de
  // première réponse (secondes, jamais négatif). Le regroupement se fait au-dessus, sur des
  // colonnes nommées : `grouping sets` ne peut pas comparer deux paramètres SQL entre eux.
  const base = db
    .select({
      month: sql<string>`to_char(${leads.receivedAt} at time zone ${timeZone}, 'YYYY-MM')`.as("month"),
      source: leads.source,
      status: leads.status,
      rejectionReason: leads.rejectionReason,
      qualifiedAt: leads.qualifiedAt,
      complementRequestedAt: leads.complementRequestedAt,
      // `greatest` ignore NULL en Postgres : sans le `case`, une demande sans réponse compterait 0 s.
      delay: sql<number | null>`case when ${leads.firstResponseAt} is null then null else greatest(0, extract(epoch from (${leads.firstResponseAt} - ${leads.receivedAt}))) end`.as("delay"),
      // Colonnes qualifiées écrites en clair : dans la liste du SELECT, Drizzle omet le nom de la
      // table, et « id » nu désignerait ici la colonne de `quotes`.
      quoted: sql<boolean>`exists (select 1 from quotes q where q.lead_id = "leads"."id" and q.number is not null)`.as("quoted"),
      signedHt: sql<number | null>`case when "leads"."status" = 'signe' then (select coalesce(q.final_ht_cents, q.total_ht_cents) from quotes q where q.lead_id = "leads"."id" and q.number is not null order by q.version desc limit 1) end`.as("signed_ht"),
    })
    .from(leads)
    .where(and(gte(leads.receivedAt, from), lt(leads.receivedAt, to)))
    .as("base");

  const reasonColumns = Object.fromEntries(
    REJECTION_REASONS.map((reason) => [
      `r_${reason}`,
      sql<number>`count(*) filter (where ${base.status} = 'rejete' and ${base.rejectionReason} = ${reason})`,
    ]),
  ) as Record<`r_${RejectionReason}`, SQL<number>>;

  const rows = await db
    .select({
      month: base.month,
      source: base.source,
      received: sql<number>`count(*)`,
      qualified: sql<number>`count(*) filter (where ${base.qualifiedAt} is not null)`,
      toComplete: sql<number>`count(*) filter (where ${base.complementRequestedAt} is not null or ${base.status} = 'a_completer')`,
      rejected: sql<number>`count(*) filter (where ${base.status} = 'rejete')`,
      responded: sql<number>`count(${base.delay})`,
      avgDelay: sql<number | null>`avg(${base.delay})`,
      medianDelay: sql<number | null>`percentile_cont(0.5) within group (order by ${base.delay})`,
      underTarget: sql<number>`count(*) filter (where ${base.delay} <= ${RESPONSE_TARGET_SECONDS})`,
      quoted: sql<number>`count(*) filter (where ${base.quoted})`,
      signed: sql<number>`count(*) filter (where ${base.status} = 'signe')`,
      lost: sql<number>`count(*) filter (where ${base.status} = 'perdu')`,
      signedHt: sql<number>`coalesce(sum(${base.signedHt}), 0)`,
      signedQuoted: sql<number>`count(*) filter (where ${base.quoted} and ${base.status} = 'signe')`,
      ...reasonColumns,
    })
    .from(base)
    .groupBy(sql`grouping sets ((${base.month}, ${base.source}), (${base.month}), (${base.source}), ())`);

  const report: KpiReport = {
    timeZone,
    months,
    sources: [],
    cells: {},
    byMonth: {},
    bySource: {},
    total: emptyKpiRow(),
    from,
    to,
  };
  const seenSources = new Set<LeadSource>();
  for (const raw of rows as RawRow[]) {
    const row = toKpiRow(raw);
    // `null` = « toutes » (ligne de total) : mois et source ne sont jamais nuls dans les données.
    if (raw.month !== null && raw.source !== null) {
      if (isLeadSource(raw.source)) report.cells[cellKey(raw.month, raw.source)] = row;
    } else if (raw.month !== null) {
      report.byMonth[raw.month] = row;
    } else if (raw.source !== null) {
      if (isLeadSource(raw.source)) {
        report.bySource[raw.source] = row;
        seenSources.add(raw.source);
      }
    } else {
      report.total = row;
    }
  }
  report.sources = LEAD_SOURCES.filter((s) => seenSources.has(s));
  return report;
}

/** Indicateurs d'un mois, toutes sources ou une seule (zéro si rien). */
export function monthRow(report: KpiReport, month: string, source: LeadSource | null): KpiRow {
  return (source ? report.cells[cellKey(month, source)] : report.byMonth[month]) ?? emptyKpiRow();
}

/** Indicateurs de toute la période, toutes sources ou une seule. */
export function periodRow(report: KpiReport, source: LeadSource | null): KpiRow {
  return (source ? report.bySource[source] : report.total) ?? emptyKpiRow();
}

/** Filtre de source lu dans l'URL : une source connue, sinon toutes (`null`). */
export function parseKpiSource(value: unknown): LeadSource | null {
  const v = Array.isArray(value) ? value[0] : value;
  return isLeadSource(v) ? v : null;
}

const MONTH_FORMAT = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });

/** « 2026-12 » -> « décembre 2026 » (la clé est déjà dans le fuseau des réglages). */
export function formatMonthKey(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month;
  return MONTH_FORMAT.format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 15)));
}

/**
 * Dépense publicitaire Meta par mois (« AAAA-MM »), d'après `ad_snapshots` (dates déjà locales).
 * Le coût par signé d'un mois = dépense du mois / demandes Meta de ce mois signées.
 */
export async function loadAdSpendByMonth(db: DbOrTx, months: readonly string[]): Promise<Record<string, number>> {
  if (months.length === 0) return {};
  const sorted = [...months].sort();
  const rows = await db
    .select({ month: sql<string>`substr(${adSnapshots.date}::text, 1, 7)`, spend: sql<number>`sum(${adSnapshots.spendCents})` })
    .from(adSnapshots)
    .where(and(gte(adSnapshots.date, `${sorted[0]}-01`), lt(adSnapshots.date, nextMonthStart(sorted[sorted.length - 1]))))
    .groupBy(sql`1`);
  const out: Record<string, number> = Object.fromEntries(months.map((m) => [m, 0]));
  for (const r of rows) if (r.month in out) out[r.month] = num(r.spend);
  return out;
}

function nextMonthStart(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${pad2(m + 1)}-01`;
}
