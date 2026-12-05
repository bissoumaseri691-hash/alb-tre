import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { SwitchForm } from "@/components/admin/switch-form";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { IconCpu } from "@/components/ui/icons";
import { Card, EmptyState, PageHeader } from "@/components/ui/page";
import { loadAgentsPage, type AgentCard, type AgentRunRow, type AiBudgetView } from "@/lib/dashboard/agents";
import { requirePermission } from "@/lib/dashboard/context";
import { EMPTY_VALUE, formatAiCost, formatDateTime, formatDuration, formatNumber, formatPercent } from "@/lib/dashboard/format";
import { setAgentSwitchAction, setGlobalSimulationAction } from "./actions";

export const metadata: Metadata = { title: "Agents" };

export default async function AgentsPage() {
  await requirePermission("agents:toggle");
  const page = await loadAgentsPage(getDb());

  return (
    <div className="page-container">
      <PageHeader
        title="Agents"
        description="Interrupteurs, mode simulation, coût IA du mois et journal des exécutions. Le journal est en lecture seule."
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Mode simulation global"
          description="Prioritaire sur les réglages de chaque agent. Tant qu'il est actif, tout est écrit en base mais aucun message ne part vers un client."
        >
          <SwitchForm
            action={setGlobalSimulationAction}
            fields={{}}
            checked={page.simulationGlobale}
            label="Simulation pour tous les agents"
            hint={page.simulationGlobale ? "Actif : aucun envoi réel." : "Coupé : les messages validés ou pré-approuvés partent réellement."}
            confirmOff={{
              title: "Couper le mode simulation ?",
              body: (
                <>
                  <p className="mb-2 font-medium">Les messages partiront réellement aux clients.</p>
                  <p className="text-muted-foreground">
                    Seuls les messages que vous validez dans « À valider » et ceux des modèles pré-approuvés partent. Vérifiez
                    d&apos;abord les modèles dans Réglages.
                  </p>
                </>
              ),
              confirmLabel: "Couper la simulation",
            }}
          />
        </Card>

        <BudgetCard budget={page.budget} monthErrors={page.monthErrors} />
      </div>

      <section className="mt-8" aria-labelledby="agents-liste">
        <h2 id="agents-liste" className="mb-3 text-lg font-semibold">
          Les cinq agents
        </h2>
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {page.agents.map((agent) => (
            <li key={agent.key}>
              <AgentCardView agent={agent} simulationGlobale={page.simulationGlobale} />
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-10" aria-labelledby="journal">
        <h2 id="journal" className="mb-1 text-lg font-semibold">
          Dernières exécutions
        </h2>
        <p className="mb-3 text-sm text-muted-foreground">
          Les {formatNumber(page.runs.length)} plus récentes. Les lignes en rouge sont des échecs : la demande concernée a été
          signalée sur Telegram et attend une personne.
        </p>
        {page.runs.length === 0 ? (
          <EmptyState icon={<IconCpu />} title="Aucune exécution" description="Le journal se remplit dès qu'un agent traite une demande." />
        ) : (
          <RunsTable runs={page.runs} />
        )}
      </section>
    </div>
  );
}

function BudgetCard({ budget, monthErrors }: { budget: AiBudgetView; monthErrors: number }) {
  const percent = Math.round(budget.ratio * 100);
  return (
    <Card
      title="Coût IA du mois"
      description="Au-delà du plafond, seuls les agents critiques continuent jusqu'au mois suivant."
      actions={
        <Link href="/reglages?onglet=ia" className="text-sm">
          Modifier le plafond
        </Link>
      }
    >
      <p className="text-2xl font-semibold tabular-nums">
        {formatAiCost(budget.spentMicroEur)}
        <span className="text-base font-normal text-muted-foreground"> sur {formatAiCost(budget.capMicroEur)}</span>
      </p>
      <div
        className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label="Part du plafond IA consommée"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent} %`}
      >
        <div
          className={budget.exceeded ? "h-full bg-danger" : budget.ratio >= 0.8 ? "h-full bg-warning" : "h-full bg-brand"}
          style={{ width: `${percent}%` }}
        />
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        {formatPercent(budget.ratio)} du plafond · {monthErrors === 0 ? "aucune erreur ce mois-ci" : `${formatNumber(monthErrors)} erreur${monthErrors > 1 ? "s" : ""} ce mois-ci`}
      </p>
      {budget.exceeded ? (
        <Alert tone="danger" className="mt-3">
          Plafond atteint : les agents non critiques sont suspendus jusqu&apos;au mois prochain.
        </Alert>
      ) : null}
    </Card>
  );
}

function AgentCardView({ agent, simulationGlobale }: { agent: AgentCard; simulationGlobale: boolean }) {
  const fields = { agent: agent.key };
  return (
    <Card
      className="h-full"
      title={agent.label}
      description={
        <span className="flex flex-wrap gap-1.5 pt-1">
          {!agent.available ? <Badge tone="neutral">{`Phase ${agent.phase} : pas encore construit`}</Badge> : null}
          {!agent.actif ? (
            <Badge tone="neutral">Arrêté</Badge>
          ) : !agent.available ? (
            <Badge tone="neutral">Activé</Badge>
          ) : agent.canRun ? (
            <Badge tone="success">En marche</Badge>
          ) : (
            <Badge tone="danger">Suspendu</Badge>
          )}
          {agent.simulationEffective ? <Badge tone="warning">Simulation</Badge> : null}
          {agent.critique ? <Badge tone="info">Critique</Badge> : null}
        </span>
      }
    >
      {agent.reason && agent.available ? (
        <Alert tone={agent.actif ? "danger" : "info"} className="mb-4">
          {agent.reason}
        </Alert>
      ) : null}

      <dl className="mb-4 grid grid-cols-3 gap-2 text-center text-sm">
        <div className="rounded-card bg-muted/50 p-2">
          <dt className="text-xs text-muted-foreground">Exécutions</dt>
          <dd className="font-semibold tabular-nums">{formatNumber(agent.month.runs)}</dd>
        </div>
        <div className={agent.month.errors > 0 ? "rounded-card bg-danger-soft p-2 text-danger-strong" : "rounded-card bg-muted/50 p-2"}>
          <dt className="text-xs">Erreurs</dt>
          <dd className="font-semibold tabular-nums">{formatNumber(agent.month.errors)}</dd>
        </div>
        <div className="rounded-card bg-muted/50 p-2">
          <dt className="text-xs text-muted-foreground">Coût</dt>
          <dd className="font-semibold tabular-nums">{formatAiCost(agent.month.costMicroEur)}</dd>
        </div>
      </dl>
      <p className="-mt-2 mb-4 text-center text-xs text-muted-foreground">Ce mois-ci</p>

      <div className="flex flex-col gap-3 border-t border-border pt-4">
        <SwitchForm
          action={setAgentSwitchAction}
          fields={{ ...fields, field: "actif" }}
          checked={agent.actif}
          label="Actif"
          hint={agent.available ? "Coupé : l'agent ne fait plus rien, une personne prend le relais." : "Sans effet tant que l'agent n'est pas construit."}
        />
        <SwitchForm
          action={setAgentSwitchAction}
          fields={{ ...fields, field: "simulation" }}
          checked={agent.simulation}
          label="Simulation pour cet agent"
          hint={simulationGlobale ? "Sans effet tant que la simulation globale est active." : "Écrit en base sans rien envoyer."}
        />
        <SwitchForm
          action={setAgentSwitchAction}
          fields={{ ...fields, field: "critique" }}
          checked={agent.critique}
          label="Critique"
          hint="Continue au-delà du plafond IA."
        />
      </div>
    </Card>
  );
}

function tokens(run: AgentRunRow): string {
  if (run.inputTokens === null && run.outputTokens === null) return EMPTY_VALUE;
  return `${formatNumber(run.inputTokens ?? 0)} / ${formatNumber(run.outputTokens ?? 0)}`;
}

function RunsTable({ runs }: { runs: AgentRunRow[] }) {
  return (
    <div className="data-table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Agent</th>
            <th>Étape</th>
            <th>Modèle</th>
            <th data-align="right">Jetons (entrée / sortie)</th>
            <th data-align="right">Coût</th>
            <th data-align="right">Durée</th>
            <th>Statut</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <tr key={run.id} data-tone={run.failed ? "danger" : undefined}>
              <td data-primary="true">
                {formatDateTime(run.createdAt)}
                {run.leadId ? (
                  <>
                    {" · "}
                    <Link href={`/leads/${run.leadId}`}>demande</Link>
                  </>
                ) : null}
              </td>
              <td>
                <span className="data-table-label">Agent</span>
                {run.agentLabel}
              </td>
              <td>
                <span className="data-table-label">Étape</span>
                <code className="text-xs">{run.step}</code>
                {run.simulated ? (
                  <Badge tone="warning" className="ml-1">
                    simulation
                  </Badge>
                ) : null}
              </td>
              <td data-empty={!run.model || undefined}>
                <span className="data-table-label">Modèle</span>
                {run.model}
              </td>
              <td data-align="right">
                <span className="data-table-label">Jetons</span>
                {tokens(run)}
              </td>
              <td data-align="right">
                <span className="data-table-label">Coût</span>
                {formatAiCost(run.costMicroEur)}
              </td>
              <td data-align="right">
                <span className="data-table-label">Durée</span>
                {run.durationMs === null ? EMPTY_VALUE : formatDuration(run.durationMs)}
              </td>
              <td>
                <span className="data-table-label">Statut</span>
                <Badge tone={run.failed ? "danger" : run.status === "bloque" ? "warning" : "success"}>{run.statusLabel}</Badge>
                {run.error ? <p className="mt-1 max-w-md text-xs [overflow-wrap:anywhere] text-danger-strong">{run.error}</p> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
