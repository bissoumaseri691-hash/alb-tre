import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { getDb } from "@/db";
import { Alert } from "@/components/ui/feedback";
import { Card, PageHeader } from "@/components/ui/page";
import { getDashboardContext, requirePermission } from "@/lib/dashboard/context";
import { EMPTY_VALUE, LEAD_SOURCE_LABELS, formatDuration, formatEuros, formatNumber, formatPercent } from "@/lib/dashboard/format";
import {
  formatMonthKey,
  loadAdSpendByMonth,
  loadKpiReport,
  monthRow,
  parseKpiSource,
  periodRow,
  type KpiReport,
  type KpiRow,
} from "@/lib/dashboard/kpis";
import { REJECTION_REASONS, REJECTION_REASON_LABELS, type LeadSource } from "@/lib/domain";

export const metadata: Metadata = { title: "Indicateurs" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * Indicateurs par source et par mois. Réservé au propriétaire : les chiffres portent sur toutes
 * les demandes (un employé ne voit que les siennes ailleurs).
 */
export default async function IndicateursPage({ searchParams }: Props) {
  await requirePermission("leads:view_all");
  const [{ simulationGlobale }, report, params] = await Promise.all([getDashboardContext(), loadKpiReport(getDb()), searchParams]);
  const source = parseKpiSource(params.source);
  const currentMonth = report.months[0];
  const adSpend = await loadAdSpendByMonth(getDb(), report.months);
  const current = monthRow(report, currentMonth, source);
  const sourceLabel = source ? LEAD_SOURCE_LABELS[source] : "toutes sources";

  // Une source choisie dans l'URL reste dans les onglets même sans demande sur la période.
  const tabs: LeadSource[] = source && !report.sources.includes(source) ? [...report.sources, source] : report.sources;

  return (
    <div className="page-container">
      <PageHeader
        title="Indicateurs"
        description="Six derniers mois. Chaque demande compte dans le mois où elle est arrivée, même si elle a été qualifiée plus tard."
      />

      <nav className="tabs mb-6" aria-label="Filtrer par source">
        <Link href="/indicateurs" className="tab" aria-current={source === null ? "page" : undefined}>
          Toutes les sources
        </Link>
        {tabs.map((s) => (
          <Link key={s} href={`/indicateurs?source=${s}`} className="tab" aria-current={source === s ? "page" : undefined}>
            {LEAD_SOURCE_LABELS[s]}
          </Link>
        ))}
      </nav>

      {simulationGlobale ? (
        <Alert tone="info" className="mb-6">
          Mode simulation : aucun message ne part, donc aucun délai de première réponse n&apos;est mesuré. Les colonnes de délai se
          rempliront quand les messages partiront réellement.
        </Alert>
      ) : null}

      <section aria-labelledby="ce-mois" className="mb-8">
        <h2 id="ce-mois" className="mb-3 text-lg font-semibold">
          {`${capitalize(formatMonthKey(currentMonth))} (${sourceLabel})`}
        </h2>
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label="Demandes reçues" value={formatNumber(current.received)} />
          <Tile
            label="Qualifiées"
            value={formatNumber(current.qualified)}
            detail={current.qualificationRate === null ? undefined : `${formatPercent(current.qualificationRate)} des demandes`}
          />
          <Tile
            label="Délai médian de première réponse"
            value={seconds(current.medianResponseSeconds)}
            detail={current.responded > 0 ? `sur ${formatNumber(current.responded)} réponse${current.responded > 1 ? "s" : ""}` : "aucune réponse partie"}
          />
          <Tile
            label="Réponses en moins de 5 minutes"
            value={current.underTargetShare === null ? EMPTY_VALUE : formatPercent(current.underTargetShare)}
            detail="objectif : toutes"
            tone={current.underTargetShare !== null && current.underTargetShare < 1 ? "warning" : undefined}
          />
        </dl>
        <dl className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label="Avec un devis validé" value={formatNumber(current.quoted)} />
          <Tile label="Signées" value={formatNumber(current.signed)} detail={current.lost > 0 ? `${formatNumber(current.lost)} perdue${current.lost > 1 ? "s" : ""}` : undefined} />
          <Tile label="Chiffre d'affaires signé (HT)" value={formatEuros(current.signedHtCents)} />
          <Tile
            label="Taux de signature des devis"
            value={current.signatureRate === null ? EMPTY_VALUE : formatPercent(current.signatureRate)}
            detail="signées parmi les demandes avec devis"
          />
        </dl>
        <p className="mt-2 text-xs text-muted-foreground">
          <Link href="/indicateurs/ecarts" className="underline">
            Écarts de prix et motifs de perte du mois
          </Link>
        </p>
      </section>

      <Section id="par-mois" title={`Par mois (${sourceLabel})`}>
        <KpiTable
          firstColumn="Mois"
          rows={report.months.map((month) => ({ key: month, label: capitalize(formatMonthKey(month)), row: monthRow(report, month, source) }))}
          total={{ label: "Six mois", row: periodRow(report, source) }}
        />
      </Section>

      <Section id="par-source" title="Par source (six mois)">
        {report.sources.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucune demande sur la période.</p>
        ) : (
          <KpiTable
            firstColumn="Source"
            rows={report.sources.map((s) => ({ key: s, label: LEAD_SOURCE_LABELS[s], row: periodRow(report, s) }))}
            total={{ label: "Toutes sources", row: report.total }}
          />
        )}
      </Section>

      <Section id="rejets" title={`Motifs de rejet (${sourceLabel})`}>
        <RejectionTable report={report} source={source} />
      </Section>

      <Card
        title="Publicité Meta"
        description="Dépense lue par l'agent 4 ; coût par signé = dépense du mois ÷ demandes Meta de ce mois signées (même tardivement)."
      >
        <div className="data-table-wrap">
          <table className="data-table" data-density="compact">
            <thead>
              <tr>
                <th>Mois</th>
                <th data-align="right">Dépense pub</th>
                <th data-align="right">Demandes Meta</th>
                <th data-align="right">Signées</th>
                <th data-align="right">Coût par signé</th>
              </tr>
            </thead>
            <tbody>
              {report.months.map((month) => {
                const meta = monthRow(report, month, "meta_lead_ads");
                const spend = adSpend[month] ?? 0;
                return (
                  <tr key={month}>
                    <td data-primary="true">{capitalize(formatMonthKey(month))}</td>
                    <td data-align="right">
                      <span className="data-table-label">Dépense pub</span>
                      {formatEuros(spend)}
                    </td>
                    <td data-align="right">
                      <span className="data-table-label">Demandes Meta</span>
                      {formatNumber(meta.received)}
                    </td>
                    <td data-align="right">
                      <span className="data-table-label">Signées</span>
                      {formatNumber(meta.signed)}
                    </td>
                    <td data-align="right">
                      <span className="data-table-label">Coût par signé</span>
                      {meta.signed > 0 ? formatEuros(Math.round(spend / meta.signed)) : EMPTY_VALUE}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function seconds(value: number | null): string {
  return value === null ? EMPTY_VALUE : formatDuration(value * 1000);
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mb-8">
      <h2 id={id} className="mb-3 text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Tile({ label, value, detail, tone }: { label: string; value: string; detail?: string; tone?: "warning" }) {
  return (
    <div className={tone === "warning" ? "rounded-card border border-warning bg-warning-soft p-3" : "rounded-card border border-border bg-card p-3"}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
      {detail ? <dd className="text-xs text-muted-foreground">{detail}</dd> : null}
    </div>
  );
}

/** `short` : en-tête sur ordinateur (le libellé complet reste lu par les lecteurs d'écran et affiché sur téléphone). */
const COLUMNS: { label: string; short?: string; render: (row: KpiRow) => string }[] = [
  { label: "Reçues", render: (r) => formatNumber(r.received) },
  { label: "Qualifiées", render: (r) => formatNumber(r.qualified) },
  { label: "Taux de qualification", short: "Taux", render: (r) => (r.qualificationRate === null ? EMPTY_VALUE : formatPercent(r.qualificationRate)) },
  { label: "À compléter", render: (r) => formatNumber(r.toComplete) },
  { label: "Rejetées", render: (r) => formatNumber(r.rejected) },
  { label: "Réponses parties", short: "Réponses", render: (r) => formatNumber(r.responded) },
  { label: "Délai moyen de première réponse", short: "Délai moyen", render: (r) => seconds(r.avgResponseSeconds) },
  { label: "Délai médian de première réponse", short: "Délai médian", render: (r) => seconds(r.medianResponseSeconds) },
  { label: "Réponses en moins de 5 minutes", short: "< 5 min", render: (r) => (r.underTargetShare === null ? EMPTY_VALUE : formatPercent(r.underTargetShare)) },
  { label: "Avec un devis validé", short: "Devis", render: (r) => formatNumber(r.quoted) },
  { label: "Signées", render: (r) => formatNumber(r.signed) },
  { label: "Perdues", render: (r) => formatNumber(r.lost) },
  { label: "Chiffre d'affaires signé (HT)", short: "CA HT", render: (r) => formatEuros(r.signedHtCents) },
  { label: "Taux de signature des devis", short: "Signature", render: (r) => (r.signatureRate === null ? EMPTY_VALUE : formatPercent(r.signatureRate)) },
];

function KpiCells({ row }: { row: KpiRow }) {
  return COLUMNS.map((column) => (
    <td key={column.label} data-align="right">
      <span className="data-table-label">{column.label}</span>
      {column.render(row)}
    </td>
  ));
}

function KpiTable({
  firstColumn,
  rows,
  total,
}: {
  firstColumn: string;
  rows: { key: string; label: string; row: KpiRow }[];
  total: { label: string; row: KpiRow };
}) {
  return (
    <div className="data-table-wrap">
      <table className="data-table" data-density="compact">
        <thead>
          <tr>
            <th>{firstColumn}</th>
            {COLUMNS.map((column) =>
              column.short ? (
                <th key={column.label} data-align="right">
                  <abbr title={column.label} className="no-underline">
                    <span aria-hidden="true">{column.short}</span>
                    <span className="sr-only">{column.label}</span>
                  </abbr>
                </th>
              ) : (
                <th key={column.label} data-align="right">
                  {column.label}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, label, row }) => (
            <tr key={key}>
              <td data-primary="true" className="md:whitespace-nowrap">
                {label}
              </td>
              <KpiCells row={row} />
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td data-primary="true" className="md:whitespace-nowrap">
              {total.label}
            </td>
            <KpiCells row={total.row} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function RejectionTable({ report, source }: { report: KpiReport; source: LeadSource | null }) {
  const total = periodRow(report, source);
  if (total.rejected === 0) return <p className="text-sm text-muted-foreground">Aucune demande rejetée sur la période.</p>;
  const reasons = REJECTION_REASONS.filter((reason) => total.rejectedByReason[reason] > 0);
  return (
    <div className="data-table-wrap">
      <table className="data-table" data-density="compact">
        <thead>
          <tr>
            <th>Motif</th>
            {report.months.map((month) => (
              <th key={month} data-align="right">
                {formatMonthKey(month)}
              </th>
            ))}
            <th data-align="right">Six mois</th>
          </tr>
        </thead>
        <tbody>
          {reasons.map((reason) => (
            <tr key={reason}>
              <td data-primary="true">{REJECTION_REASON_LABELS[reason]}</td>
              {report.months.map((month) => (
                <td key={month} data-align="right">
                  <span className="data-table-label">{capitalize(formatMonthKey(month))}</span>
                  {formatNumber(monthRow(report, month, source).rejectedByReason[reason])}
                </td>
              ))}
              <td data-align="right">
                <span className="data-table-label">Six mois</span>
                {formatNumber(total.rejectedByReason[reason])}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
