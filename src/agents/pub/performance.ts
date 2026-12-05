/**
 * Résultats par pub sur une période, croisés avec le CRM (agent 4) : dépense et leads de Meta
 * (`ad_snapshots`), demandes Meta reçues de cette pub, qualifiées, avec devis validé, signées.
 * Partagé par l'écran « Publicité » et les propositions de la semaine.
 */
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { adSnapshots, leads } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { zonedMidnightToUtc } from "@/lib/ai/month";
import { addDays } from "./monitor";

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

/** Coût par unité en centimes ; null sans unité. */
export function costPer(spendCents: number, units: number): number | null {
  return units > 0 ? Math.round(spendCents / units) : null;
}

function n(v: unknown): number {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
}

function dayStart(day: string, timeZone: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return zonedMidnightToUtc(y, m, d, timeZone);
}

/** Du `from` au `to` inclus (dates locales AAAA-MM-JJ), triées par dépense. */
export async function adPerformance(db: DbOrTx, p: { from: string; to: string; timeZone: string }): Promise<AdLine[]> {
  const start = dayStart(p.from, p.timeZone);
  const end = dayStart(addDays(p.to, 1), p.timeZone);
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
    .where(and(gte(adSnapshots.date, p.from), lt(adSnapshots.date, addDays(p.to, 1))))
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
  return [...ids]
    .map((adId) => {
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
    })
    .sort((x, y) => y.spendCents - x.spendCents || y.crmLeads - x.crmLeads);
}
