import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { getDb } from "@/db";
import { Card, EmptyState, PageHeader } from "@/components/ui/page";
import { requirePermission } from "@/lib/dashboard/context";
import { EMPTY_VALUE, formatDate, formatEuros, formatNumber, formatPercent, serviceLabel } from "@/lib/dashboard/format";
import { proposalText, signedPercent } from "@/lib/dashboard/price-gaps-view";
import { formatMonthKey } from "@/lib/dashboard/kpis";
import {
  GAP_MIN_SAMPLES,
  currentMonthKey,
  loadPriceGapReport,
  parseMonthKey,
} from "@/lib/dashboard/price-gaps";
import { LOSS_REASONS, LOSS_REASON_LABELS } from "@/lib/domain";
import { getSetting } from "@/lib/settings";

export const metadata: Metadata = { title: "Écarts de prix" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const MONTHS_SHOWN = 6;

/**
 * Rapport mensuel des écarts de prix (propriétaire) : devis validés du mois, montant calculé par
 * la grille et montant final, motifs de perte, propositions calculées par le code. Rien n'est
 * appliqué automatiquement : la grille ne change que dans Réglages.
 */
export default async function PriceGapsPage({ searchParams }: Props) {
  await requirePermission("leads:view_all");
  const db = getDb();
  const [{ fuseau }, params] = await Promise.all([getSetting(db, "horaires"), searchParams]);
  const current = currentMonthKey(new Date(), fuseau);
  const months = lastMonths(current, MONTHS_SHOWN);
  const asked = parseMonthKey(params.mois);
  const month = asked && asked <= current ? asked : current;
  const report = await loadPriceGapReport(db, month);
  const tabs = months.includes(month) ? months : [month, ...months];
  const t = report.totals;

  return (
    <div className="page-container">
      <PageHeader
        back={{ href: "/indicateurs", label: "Indicateurs" }}
        title={`Écarts de prix : ${formatMonthKey(month)}`}
        description="Devis validés dans le mois : montant calculé par la grille et montant final. Les propositions sont calculées par le code ; c'est vous qui changez la grille."
      />

      <nav className="tabs mb-6" aria-label="Choisir le mois">
        {tabs.map((m) => (
          <Link key={m} href={`/indicateurs/ecarts?mois=${m}`} className="tab" aria-current={m === month ? "page" : undefined}>
            {capitalize(formatMonthKey(m))}
          </Link>
        ))}
      </nav>

      <dl className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Tile label="Devis validés" value={formatNumber(t.count)} />
        <Tile label="Modifiés à la validation" value={formatNumber(t.modified)} detail={t.count ? `${formatPercent(t.modified / t.count)} des devis` : undefined} />
        <Tile label="Écart moyen" value={t.meanAbsDeviationBp === null ? EMPTY_VALUE : formatPercent(t.meanAbsDeviationBp / 10_000, 1)} detail="en valeur absolue" />
        <Tile label="Calculé → final (HT)" value={formatEuros(t.finalHtCents)} detail={`calculé : ${formatEuros(t.computedHtCents)}`} />
        <Tile label="Sous le coût" value={formatNumber(t.belowCost)} detail="sous le plancher horaire" />
      </dl>

      <Card
        title="Propositions pour la grille"
        description={`À partir de ${GAP_MIN_SAMPLES} devis d'un même service, quand l'écart médian dépasse 5 %. À appliquer vous-même, si vous êtes d'accord.`}
        className="mb-6"
      >
        {report.proposals.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucune proposition ce mois-ci : pas assez de devis, ou des écarts faibles.</p>
        ) : (
          <ul className="flex list-disc flex-col gap-2 pl-5 text-sm">
            {report.proposals.map((p, i) => (
              <li key={i}>{proposalText(p)}</li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-sm">
          <Link href="/reglages?onglet=grille" className="underline">
            Ouvrir la grille tarifaire
          </Link>
        </p>
      </Card>

      <section aria-labelledby="par-service" className="mb-8">
        <h2 id="par-service" className="mb-3 text-lg font-semibold">
          Par service
        </h2>
        {report.byService.length === 0 ? (
          <EmptyState title="Aucun devis validé ce mois-ci" />
        ) : (
          <div className="data-table-wrap">
            <table className="data-table" data-density="compact">
              <thead>
                <tr>
                  <th>Service</th>
                  <th data-align="right">Devis</th>
                  <th data-align="right">Modifiés</th>
                  <th data-align="right">À la hausse</th>
                  <th data-align="right">À la baisse</th>
                  <th data-align="right">Écart médian</th>
                </tr>
              </thead>
              <tbody>
                {report.byService.map((s) => (
                  <tr key={s.service ?? "aucun"}>
                    <td data-primary="true">{serviceLabel(s.service)}</td>
                    <Cell label="Devis">{formatNumber(s.count)}</Cell>
                    <Cell label="Modifiés">{formatNumber(s.modified)}</Cell>
                    <Cell label="À la hausse">{formatNumber(s.up)}</Cell>
                    <Cell label="À la baisse">{formatNumber(s.down)}</Cell>
                    <Cell label="Écart médian">{signedPercent(s.medianDeviationBp)}</Cell>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {report.quotes.length > 0 ? (
        <section aria-labelledby="devis" className="mb-8">
          <h2 id="devis" className="mb-3 text-lg font-semibold">
            Devis du mois
          </h2>
          <div className="data-table-wrap">
            <table className="data-table" data-density="compact">
              <thead>
                <tr>
                  <th>Devis</th>
                  <th>Validé le</th>
                  <th>Service</th>
                  <th data-align="right">Calculé HT</th>
                  <th data-align="right">Final HT</th>
                  <th data-align="right">Écart</th>
                  <th>Motif de la modification</th>
                </tr>
              </thead>
              <tbody>
                {report.quotes.map((q) => (
                  <tr key={q.quoteId}>
                    <td data-primary="true">
                      <Link href={`/devis/${q.quoteId}`} className="underline">
                        {q.number}
                      </Link>
                      {q.belowCost ? <span className="ml-1 text-xs text-warning-strong">(sous le coût)</span> : null}
                    </td>
                    <Cell label="Validé le" align="left">
                      {formatDate(q.validatedAt)}
                    </Cell>
                    <Cell label="Service" align="left">
                      {serviceLabel(q.service)}
                    </Cell>
                    <Cell label="Calculé HT">{formatEuros(q.computedHtCents)}</Cell>
                    <Cell label="Final HT">{formatEuros(q.finalHtCents)}</Cell>
                    <Cell label="Écart">{q.modified ? signedPercent(q.deviationBp) : "—"}</Cell>
                    <Cell label="Motif" align="left">
                      {q.reason ?? EMPTY_VALUE}
                    </Cell>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section aria-labelledby="pertes" className="mb-8">
        <h2 id="pertes" className="mb-3 text-lg font-semibold">
          Motifs de perte
        </h2>
        {report.losses.total === 0 ? (
          <p className="text-sm text-muted-foreground">Aucune demande perdue ce mois-ci.</p>
        ) : (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {LOSS_REASONS.map((r) => (
              <Tile key={r} label={LOSS_REASON_LABELS[r]} value={formatNumber(report.losses.byReason[r])} />
            ))}
          </dl>
        )}
      </section>
    </div>
  );
}

function lastMonths(current: string, count: number): string[] {
  const [y, m] = current.split("-").map(Number);
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const index = y * 12 + (m - 1) - i;
    out.push(`${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`);
  }
  return out;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function Cell({ label, children, align = "right" }: { label: string; children: ReactNode; align?: "left" | "right" }) {
  return (
    <td data-align={align === "right" ? "right" : undefined}>
      <span className="data-table-label">{label}</span>
      {children}
    </td>
  );
}

function Tile({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-card border border-border bg-card p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
      {detail ? <dd className="text-xs text-muted-foreground">{detail}</dd> : null}
    </div>
  );
}
