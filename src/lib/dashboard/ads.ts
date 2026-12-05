import "server-only";
import { and, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { adSnapshots, agentRuns, leads } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { PUB_AGENT, addDays, localDate } from "@/agents/pub/monitor";
import { zonedMidnightToUtc } from "@/lib/ai/month";
import { getAgentControl } from "@/lib/agents/control";
import { getSetting } from "@/lib/settings";

/**
 * Écran « Publicité » (agent 4) : résultats des 30 derniers jours par pub, croisés avec le CRM
 * (leads Meta reçus, qualifiés, avec devis validé, signés) — l'indicateur de pilotage est le
 * coût par devis SIGNÉ (SPEC). Lecture seule.
 */

export const ADS_WINDOW_DAYS = 30;

export type AdLine = {
  adId: string;
  adName: string | null;
  campaignName: string | null;
  spendCents: number;
  impressions: number;
  clicks: number;
  /** Leads comptés par Meta. */
  metaLeads: number;
  /** Demandes reçues dans le CRM depuis cette pub (source Meta, même période). */
  crmLeads: number;
  qualified: number;
  quoted: number;
  signed: number;
};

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

/** Coût par unité en centimes ; null sans unité. */
export function costPer(spendCents: number, units: number): number | null {
  return units > 0 ? Math.round(spendCents / units) : null;
}

function n(v: unknown): number {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
}

export async function loadAdsOverview(db: DbOrTx, opts: { now: Date; tokenConfigured: boolean }): Promise<AdsOverview> {
  const [settings, horaires, control] = await Promise.all([
    getSetting(db, "publicite"),
    getSetting(db, "horaires"),
    getAgentControl(db, PUB_AGENT, opts.now),
  ]);
  const to = localDate(opts.now, horaires.fuseau);
  const from = addDays(to, -(ADS_WINDOW_DAYS - 1));
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = addDays(to, 1).split("-").map(Number);
  const start = zonedMidnightToUtc(fy, fm, fd, horaires.fuseau);
  const end = zonedMidnightToUtc(ty, tm, td, horaires.fuseau);

  const ads = await db
    .select({
      adId: adSnapshots.adId,
      adName: sql<string | null>`max(${adSnapshots.adName})`,
      campaignName: sql<string | null>`max(${adSnapshots.campaignName})`,
      spend: sql<number>`sum(${adSnapshots.spendCents})`,
      impressions: sql<number>`sum(${adSnapshots.impressions})`,
      clicks: sql<number>`sum(${adSnapshots.clicks})`,
      leads: sql<number>`sum(${adSnapshots.leads})`,
    })
    .from(adSnapshots)
    .where(and(gte(adSnapshots.date, from), lt(adSnapshots.date, addDays(to, 1))))
    .groupBy(adSnapshots.adId);

  const crm = await db
    .select({
      adId: leads.adId,
      received: sql<number>`count(*)`,
      qualified: sql<number>`count(*) filter (where ${leads.qualifiedAt} is not null)`,
      quoted: sql<number>`count(*) filter (where exists (select 1 from quotes q where q.lead_id = "leads"."id" and q.number is not null))`,
      signed: sql<number>`count(*) filter (where ${leads.status} = 'signe')`,
    })
    .from(leads)
    .where(and(eq(leads.source, "meta_lead_ads"), gte(leads.receivedAt, start), lt(leads.receivedAt, end), sql`${leads.adId} is not null`))
    .groupBy(leads.adId);
  const crmByAd = new Map(crm.map((c) => [c.adId as string, c]));

  const ids = new Set([...ads.map((a) => a.adId), ...crmByAd.keys()]);
  const lines: AdLine[] = [...ids].map((adId) => {
    const a = ads.find((x) => x.adId === adId);
    const c = crmByAd.get(adId);
    return {
      adId,
      adName: a?.adName ?? null,
      campaignName: a?.campaignName ?? null,
      spendCents: n(a?.spend),
      impressions: n(a?.impressions),
      clicks: n(a?.clicks),
      metaLeads: n(a?.leads),
      crmLeads: n(c?.received),
      qualified: n(c?.qualified),
      quoted: n(c?.quoted),
      signed: n(c?.signed),
    };
  });
  lines.sort((x, y) => y.spendCents - x.spendCents || y.crmLeads - x.crmLeads);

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
