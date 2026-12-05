import "server-only";
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { agentRuns, approvals } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import type { AdApplication } from "@/agents/pub/apply";
import { PUB_AGENT, addDays, localDate } from "@/agents/pub/monitor";
import { adPerformance, type AdLine } from "@/agents/pub/performance";
import { getAgentControl } from "@/lib/agents/control";
import { getSetting } from "@/lib/settings";

export { costPer, type AdLine } from "@/agents/pub/performance";

/**
 * Écran « Publicité » (agent 4) : résultats des 30 derniers jours par pub, croisés avec le CRM
 * (leads Meta reçus, qualifiés, avec devis validé, signés) — l'indicateur de pilotage est le
 * coût par devis SIGNÉ (SPEC). Plus les décisions validées et leur suite chez Meta (phase 4d).
 */

export const ADS_WINDOW_DAYS = 30;

export type AdsOverview = {
  configured: { account: boolean; token: boolean };
  agent: { enabled: boolean; simulation: boolean };
  from: string;
  to: string;
  lines: AdLine[];
  totals: Omit<AdLine, "adId" | "adName" | "campaignName">;
  lastReportAt: Date | null;
  lastError: { at: Date; message: string | null } | null;
  recentAlerts: Array<{ at: Date; kind: string }>;
};

export async function loadAdsOverview(db: DbOrTx, opts: { now: Date; tokenConfigured: boolean }): Promise<AdsOverview> {
  const [settings, horaires, control] = await Promise.all([
    getSetting(db, "publicite"),
    getSetting(db, "horaires"),
    getAgentControl(db, PUB_AGENT, opts.now),
  ]);
  const to = localDate(opts.now, horaires.fuseau);
  const from = addDays(to, -(ADS_WINDOW_DAYS - 1));
  const lines = await adPerformance(db, { from, to, timeZone: horaires.fuseau });

  const totals = lines.reduce(
    (t, l) => ({
      spendCents: t.spendCents + l.spendCents,
      impressions: t.impressions + l.impressions,
      clicks: t.clicks + l.clicks,
      metaLeads: t.metaLeads + l.metaLeads,
      crmLeads: t.crmLeads + l.crmLeads,
      qualified: t.qualified + l.qualified,
      quoted: t.quoted + l.quoted,
      signed: t.signed + l.signed,
    }),
    { spendCents: 0, impressions: 0, clicks: 0, metaLeads: 0, crmLeads: 0, qualified: 0, quoted: 0, signed: 0 },
  );

  const runs = await db
    .select({ step: agentRuns.step, status: agentRuns.status, error: agentRuns.error, output: agentRuns.output, createdAt: agentRuns.createdAt })
    .from(agentRuns)
    .where(and(eq(agentRuns.agent, PUB_AGENT), inArray(agentRuns.step, ["rapport", "alerte", "erreur"])))
    .orderBy(desc(agentRuns.createdAt))
    .limit(50);
  const lastReport = runs.find((r) => r.step === "rapport");
  const lastError = runs.find((r) => r.step === "erreur");
  return {
    configured: { account: settings.compteId !== "", token: opts.tokenConfigured },
    agent: { enabled: control.enabled, simulation: control.simulation },
    from,
    to,
    lines,
    totals,
    lastReportAt: lastReport?.createdAt ?? null,
    lastError: lastError ? { at: lastError.createdAt, message: lastError.error } : null,
    recentAlerts: runs
      .filter((r) => r.step === "alerte")
      .slice(0, 10)
      .map((r) => ({ at: r.createdAt, kind: String((r.output as { type?: unknown } | null)?.type ?? "alerte") })),
  };
}

export const AD_DECISIONS_WINDOW_DAYS = 60;

export type AdDecisionRow = {
  approvalId: string;
  kind: "couper" | "variantes";
  summary: string;
  decision: "valide" | "modifie" | "refuse";
  decidedAt: Date | null;
  /** Suite chez Meta ; null : pas encore traitée (ou refusée). */
  application: AdApplication | null;
};

/** Propositions de l'agent 4 tranchées depuis 60 jours, avec leur suite chez Meta (pubs créées à activer). */
export async function listAdDecisions(db: DbOrTx, opts: { now: Date }): Promise<AdDecisionRow[]> {
  const since = new Date(opts.now.getTime() - AD_DECISIONS_WINDOW_DAYS * 86_400_000);
  const rows = await db
    .select({ id: approvals.id, objectType: approvals.objectType, summary: approvals.summary, status: approvals.status, decidedAt: approvals.decidedAt, preview: approvals.preview })
    .from(approvals)
    .where(and(eq(approvals.type, "pub"), inArray(approvals.status, ["valide", "modifie", "refuse"]), gte(approvals.decidedAt, since)))
    .orderBy(desc(approvals.decidedAt))
    .limit(30);
  return rows.map((r) => {
    const app = r.preview.application as AdApplication | undefined;
    return {
      approvalId: r.id,
      kind: r.objectType === "pub_pause" ? "couper" : "variantes",
      summary: r.summary,
      decision: r.status as AdDecisionRow["decision"],
      decidedAt: r.decidedAt,
      application: app && typeof app === "object" && typeof app.status === "string" ? app : null,
    };
  });
}
