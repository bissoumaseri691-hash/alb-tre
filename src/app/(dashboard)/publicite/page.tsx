import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { getDb } from "@/db";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { Card, EmptyState, PageHeader } from "@/components/ui/page";
import type { ApplicationStatus } from "@/agents/pub/apply";
import { costPer, listAdDecisions, loadAdsOverview, type AdDecisionRow, type AdLine } from "@/lib/dashboard/ads";
import { requirePermission } from "@/lib/dashboard/context";
import { EMPTY_VALUE, formatDate, formatDateTime, formatEuros, formatNumber } from "@/lib/dashboard/format";
import { capiSummary } from "@/agents/pub/conversions";
import { isMetaAdsConfigured } from "@/lib/meta/ads";
import { CRM_STAGES, CRM_STAGE_ORDER, isMetaCapiConfigured } from "@/lib/meta/capi";
import { getSetting } from "@/lib/settings";
import { NOTIFICATION_KIND_LABELS, type NotificationKind } from "@/lib/notify";
import { activateAdAction } from "./actions";

export const metadata: Metadata = { title: "Publicité" };

/**
 * Agent 4 (propriétaire) : résultats Meta des 30 derniers jours, croisés avec le CRM, puis les
 * décisions validées et leur suite chez Meta (phase 4d) : pubs créées en pause, activées d'un clic.
 */
export default async function PublicitePage() {
  await requirePermission("ads:decide");
  const db = getDb();
  const now = new Date();
  const [o, capi, { pixelId, ecritureMeta }, decisions] = await Promise.all([
    loadAdsOverview(db, { now, tokenConfigured: isMetaAdsConfigured() }),
    capiSummary(db, new Date(now.getTime() - 30 * 86_400_000)),
    getSetting(db, "publicite"),
    listAdDecisions(db, { now }),
  ]);
  const capiReady = pixelId !== "" && isMetaCapiConfigured();
  const t = o.totals;
  const ready = o.configured.account && o.configured.token && o.agent.enabled;

  return (
    <div className="page-container">
      <PageHeader
        title="Publicité Meta"
        description={`Du ${formatDate(o.from)} au ${formatDate(o.to)}. L'agent lit les résultats chaque heure ; il n'écrit chez Meta qu'après votre validation, et c'est vous qui activez.`}
      />

      {!ready ? (
        <Alert tone="info" className="mb-6" title="Agent 4 pas encore en service">
          <ul className="list-disc pl-5">
            {!o.configured.account ? (
              <li>
                Renseignez l&apos;identifiant du compte publicitaire dans{" "}
                <Link href="/reglages?onglet=publicite" className="underline">
                  Réglages &gt; Publicité
                </Link>
                .
              </li>
            ) : null}
            {!o.configured.token ? <li>Ajoutez le jeton d&apos;utilisateur système Meta (permission ads_read) dans Vercel : META_ADS_ACCESS_TOKEN.</li> : null}
            {!o.agent.enabled ? (
              <li>
                Allumez l&apos;agent 4 dans{" "}
                <Link href="/agents" className="underline">
                  Agents
                </Link>
                .
              </li>
            ) : null}
          </ul>
        </Alert>
      ) : null}
      {o.lastError ? (
        <Alert tone="danger" className="mb-6" title={`Dernière erreur de lecture : ${formatDateTime(o.lastError.at)}`}>
          {o.lastError.message ?? "Erreur sans détail."}
        </Alert>
      ) : null}

      <dl className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Dépense" value={formatEuros(t.spendCents)} />
        <Tile label="Leads (Meta)" value={formatNumber(t.metaLeads)} detail={`${formatNumber(t.crmLeads)} reçus dans le CRM`} />
        <Tile label="Coût par lead qualifié" value={money(costPer(t.spendCents, t.qualified))} detail={`${formatNumber(t.qualified)} qualifié(s)`} />
        <Tile label="Coût par devis signé" value={money(costPer(t.spendCents, t.signed))} detail={`${formatNumber(t.signed)} signé(s), ${formatNumber(t.quoted)} devis`} />
      </dl>

      <section aria-labelledby="par-pub" className="mb-8">
        <h2 id="par-pub" className="mb-3 text-lg font-semibold">
          Par pub
        </h2>
        {o.lines.length === 0 ? (
          <EmptyState title="Aucun résultat sur la période" description="Les résultats apparaissent dès la première lecture de l'agent." />
        ) : (
          <div className="data-table-wrap">
            <table className="data-table" data-density="compact">
              <thead>
                <tr>
                  <th>Pub</th>
                  <th data-align="right">Dépense</th>
                  <th data-align="right">Leads Meta</th>
                  <th data-align="right">Reçus</th>
                  <th data-align="right">Qualifiés</th>
                  <th data-align="right">Devis</th>
                  <th data-align="right">Signés</th>
                  <th data-align="right">Coût / devis</th>
                  <th data-align="right">Coût / signé</th>
                </tr>
              </thead>
              <tbody>
                {o.lines.map((l) => (
                  <AdRow key={l.adId} line={l} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Card
        title="Décisions et suite chez Meta"
        description={
          ecritureMeta
            ? "Vos décisions validées sont appliquées chez Meta : pub coupée mise en pause, variantes créées EN PAUSE. Vous les activez ici, si le budget par jour ne dépasse pas le plafond."
            : "Écriture chez Meta non autorisée (Réglages > Publicité) : appliquez vos décisions dans le Gestionnaire de publicités."
        }
        className="mb-6"
      >
        {decisions.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucune proposition tranchée depuis 60 jours.</p>
        ) : (
          <ul className="flex flex-col gap-4">
            {decisions.map((d) => (
              <DecisionItem key={d.approvalId} row={d} />
            ))}
          </ul>
        )}
      </Card>

      <Card
        title="Étapes renvoyées à Meta (30 jours)"
        description="API Conversions pour le CRM : Meta apprend quels leads deviennent des clients. Envoyées chaque heure, jamais en simulation."
        className="mb-6"
      >
        {capiReady ? null : (
          <p className="mb-2 text-sm text-muted-foreground">
            Pas encore actif : identifiant du pixel (Réglages &gt; Publicité) et jeton META_CAPI_ACCESS_TOKEN nécessaires.
          </p>
        )}
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {CRM_STAGE_ORDER.map((stage) => (
            <Tile key={stage} label={CRM_STAGES[stage]} value={formatNumber(capi[stage])} />
          ))}
        </dl>
      </Card>

      <Card title="Alertes et rapports" description="Rapport chaque matin sur Telegram ; alertes immédiates, une seule fois chacune.">
        <p className="mb-2 text-sm">Dernier rapport : {o.lastReportAt ? formatDateTime(o.lastReportAt) : "aucun pour l'instant"}.</p>
        {o.recentAlerts.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucune alerte.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {o.recentAlerts.map((a, i) => (
              <li key={i}>
                {formatDateTime(a.at)} : {kindLabel(a.kind)}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

const APPLICATION_LABELS: Record<ApplicationStatus, { label: string; tone: BadgeTone }> = {
  applique: { label: "Appliquée chez Meta", tone: "success" },
  simule: { label: "Simulation", tone: "info" },
  a_faire_a_la_main: { label: "À faire à la main", tone: "warning" },
  erreur: { label: "Erreur", tone: "danger" },
};

function DecisionItem({ row: d }: { row: AdDecisionRow }) {
  const app = d.application;
  const badge = d.decision === "refuse" ? { label: "Refusée", tone: "neutral" as const } : app ? APPLICATION_LABELS[app.status] : { label: "En cours", tone: "neutral" as const };
  return (
    <li className="border-b border-border pb-3 text-sm last:border-b-0 last:pb-0">
      <p className="flex flex-wrap items-center gap-2">
        <Badge tone={badge.tone}>{badge.label}</Badge>
        <span className="font-medium">{d.summary}</span>
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        {d.kind === "couper" ? "Couper une pub" : "Variantes de texte"}
        {d.decidedAt ? ` · décidée le ${formatDateTime(d.decidedAt)}` : ""}
      </p>
      {app && d.decision !== "refuse" ? <p className="mt-1">{app.message}</p> : null}
      {app?.status === "applique" && app.ads?.length ? (
        <ul className="mt-2 flex flex-col gap-2">
          {app.ads.map((ad) => (
            <li key={ad.adId} className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border p-2">
              <span>
                {ad.name}
                <span className="block text-xs text-muted-foreground">
                  {ad.activatedAt ? `Activée le ${formatDateTime(new Date(ad.activatedAt))}` : "En pause chez Meta"}
                </span>
              </span>
              {ad.activatedAt ? (
                <Badge tone="success">Active</Badge>
              ) : (
                <ActionForm action={activateAdAction} submitLabel="Activer" pendingLabel="Vérification du budget…" submitVariant="secondary">
                  <input type="hidden" name="approvalId" value={d.approvalId} />
                  <input type="hidden" name="adId" value={ad.adId} />
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function kindLabel(kind: string): string {
  return kind in NOTIFICATION_KIND_LABELS ? NOTIFICATION_KIND_LABELS[kind as NotificationKind] : "Alerte";
}

function money(cents: number | null): string {
  return cents === null ? EMPTY_VALUE : formatEuros(cents);
}

function AdRow({ line: l }: { line: AdLine }) {
  return (
    <tr>
      <td data-primary="true">
        {l.adName ?? `Pub ${l.adId}`}
        {l.campaignName ? <span className="block text-xs text-muted-foreground">{l.campaignName}</span> : null}
      </td>
      <Cell label="Dépense">{formatEuros(l.spendCents)}</Cell>
      <Cell label="Leads Meta">{formatNumber(l.metaLeads)}</Cell>
      <Cell label="Reçus">{formatNumber(l.crmLeads)}</Cell>
      <Cell label="Qualifiés">{formatNumber(l.qualified)}</Cell>
      <Cell label="Devis">{formatNumber(l.quoted)}</Cell>
      <Cell label="Signés">{formatNumber(l.signed)}</Cell>
      <Cell label="Coût / devis">{money(costPer(l.spendCents, l.quoted))}</Cell>
      <Cell label="Coût / signé">{money(costPer(l.spendCents, l.signed))}</Cell>
    </tr>
  );
}

function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <td data-align="right">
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
