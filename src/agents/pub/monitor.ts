/**
 * Agent 4 — lecture des résultats publicitaires (SPEC « Agent 4 — Publicité Meta », phase 4a).
 *
 * Chaque heure :
 * 1. copie les résultats par pub et par jour des 3 derniers jours et d'aujourd'hui dans
 *    `ad_snapshots` (Meta ajuste les jours récents : les lignes sont mises à jour, jamais doublées) ;
 * 2. alertes immédiates, une seule fois chacune : dépense du jour au-dessus du seuil ; coût par
 *    lead du jour au moins deux fois la moyenne des 7 jours précédents ; pub refusée ou en
 *    difficulté (`DISAPPROVED`, `WITH_ISSUES`) ;
 * 3. à partir de l'heure du rapport (7 h par défaut), une fois par jour : rapport Telegram en
 *    5 lignes sur la veille — dépense, leads, qualifiés, signés, coût par signé (30 jours).
 *
 * Lecture seule : rien n'est créé, activé ni dépensé chez Meta. Les « une seule fois » sont des
 * lignes du journal des agents (`agent_runs`, agent `pub`, étape `alerte` ou `rapport`).
 * Les dates sont celles du fuseau des réglages, qui doit être celui du compte publicitaire.
 */
import { and, eq, gte, isNotNull, lt, sql, sum } from "drizzle-orm";
import { adSnapshots, agentRuns, leads } from "@/db/schema";
import type { Db, DbOrTx } from "@/db/types";
import { wallClockInTimeZone, zonedMidnightToUtc } from "@/lib/ai/month";
import { getAgentControl } from "@/lib/agents/control";
import { logAgentRun } from "@/lib/agents/runs";
import type { AdInsightRow, AdStatus, MetaAdsClient } from "@/lib/meta/ads";
import { MetaPermissionError } from "@/lib/meta/graph";
import { notifyOwners, type PubStats, type TelegramClient, type WhatsAppClient } from "@/lib/notify";
import { getSetting } from "@/lib/settings";

export const PUB_AGENT = "pub";
/** Jours relus en plus d'aujourd'hui (Meta ajuste l'attribution des jours récents). */
export const SYNC_PAST_DAYS = 3;
/** Moyenne du coût par lead : 7 jours, et au moins 3 leads pour être parlante. */
export const CPL_WINDOW_DAYS = 7;
export const CPL_MIN_LEADS = 3;
export const COST_PER_SIGNED_WINDOW_DAYS = 30;
export const PROBLEM_STATUSES = ["DISAPPROVED", "WITH_ISSUES"] as const;

export type PubDeps = {
  db: Db;
  ads: MetaAdsClient;
  /** Jeton META_ADS_ACCESS_TOKEN présent. */
  adsConfigured: boolean;
  telegram: TelegramClient;
  /** Alertes internes par WhatsApp (absent dans les tests : Telegram seulement). */
  whatsapp?: WhatsAppClient;
  appUrl: string;
  now: () => Date;
  reportError: (err: unknown, context: Record<string, unknown>) => void;
};

// ---------------------------------------------------------------------------
// Dates locales (AAAA-MM-JJ dans le fuseau des réglages)
// ---------------------------------------------------------------------------

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function localDate(now: Date, timeZone: string): string {
  const w = wallClockInTimeZone(now, timeZone);
  return `${w.year}-${pad2(w.month)}-${pad2(w.day)}`;
}

/** Ajoute des jours à une date civile (calcul en UTC, sans fuseau). */
export function addDays(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function dayStartUtc(day: string, timeZone: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return zonedMidnightToUtc(y, m, d, timeZone);
}

// ---------------------------------------------------------------------------
// Marqueurs « une seule fois » (journal des agents)
// ---------------------------------------------------------------------------

export async function markerExists(db: DbOrTx, step: string, key: string): Promise<boolean> {
  const rows = await db
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(and(eq(agentRuns.agent, PUB_AGENT), eq(agentRuns.step, step), sql`${agentRuns.input}->>'cle' = ${key}`))
    .limit(1);
  return rows.length > 0;
}

async function mark(db: DbOrTx, step: string, key: string, output: unknown, simulated: boolean): Promise<void> {
  await logAgentRun(db, { agent: PUB_AGENT, step, input: { cle: key }, output, status: "ok", simulated });
}

// ---------------------------------------------------------------------------
// 1. Copie des résultats
// ---------------------------------------------------------------------------

export class AdAccountCurrencyError extends MetaPermissionError {}

/** Écrit (ou met à jour) une ligne par pub et par jour. Refuse un compte qui n'est pas en euros. */
export async function storeAdSnapshots(db: DbOrTx, rows: readonly AdInsightRow[]): Promise<number> {
  const foreign = rows.find((r) => r.currency && r.currency !== "EUR");
  if (foreign) {
    throw new AdAccountCurrencyError(`Le compte publicitaire est en ${foreign.currency} : seuls les comptes en euros sont pris en charge.`, {
      httpStatus: null,
      code: null,
      subcode: null,
      fbtraceId: null,
    });
  }
  for (const r of rows) {
    const values = {
      campaignId: r.campaignId,
      campaignName: r.campaignName,
      adsetId: r.adsetId,
      adsetName: r.adsetName,
      adName: r.adName,
      spendCents: r.spendCents,
      impressions: r.impressions,
      clicks: r.clicks,
      leads: r.leads,
      raw: { devise: r.currency },
    };
    await db
      .insert(adSnapshots)
      .values({ date: r.date, adId: r.adId, ...values })
      .onConflictDoUpdate({ target: [adSnapshots.date, adSnapshots.adId], set: values });
  }
  return rows.length;
}

// ---------------------------------------------------------------------------
// Chiffres
// ---------------------------------------------------------------------------

async function spendAndLeads(db: DbOrTx, from: string, to: string): Promise<{ spendCents: number; leads: number }> {
  const [row] = await db
    .select({ spend: sum(adSnapshots.spendCents), leads: sum(adSnapshots.leads) })
    .from(adSnapshots)
    .where(and(gte(adSnapshots.date, from), lt(adSnapshots.date, addDays(to, 1))));
  return { spendCents: Number(row?.spend ?? 0), leads: Number(row?.leads ?? 0) };
}

/** Rapport d'un jour (dates locales) : 5 chiffres, croisés avec le CRM. */
export async function dailyAdReport(db: DbOrTx, day: string, timeZone: string): Promise<PubStats> {
  const start = dayStartUtc(day, timeZone);
  const end = dayStartUtc(addDays(day, 1), timeZone);
  const { spendCents } = await spendAndLeads(db, day, day);
  const meta = eq(leads.source, "meta_lead_ads");
  const [received] = await db
    .select({ n: sql<number>`count(*)`, qualified: sql<number>`count(*) filter (where ${leads.qualifiedAt} is not null)` })
    .from(leads)
    .where(and(meta, gte(leads.receivedAt, start), lt(leads.receivedAt, end)));
  const signedOn = async (from: Date) => {
    const [row] = await db
      .select({ n: sql<number>`count(*)` })
      .from(leads)
      .where(and(meta, eq(leads.status, "signe"), isNotNull(leads.closedAt), gte(leads.closedAt, from), lt(leads.closedAt, end)));
    return Number(row?.n ?? 0);
  };
  const windowStartDay = addDays(day, -(COST_PER_SIGNED_WINDOW_DAYS - 1));
  const signed30 = await signedOn(dayStartUtc(windowStartDay, timeZone));
  const spend30 = (await spendAndLeads(db, windowStartDay, day)).spendCents;
  return {
    depenseCents: spendCents,
    leads: Number(received?.n ?? 0),
    qualifies: Number(received?.qualified ?? 0),
    signes: await signedOn(start),
    coutParSigneCents: signed30 > 0 ? Math.round(spend30 / signed30) : null,
  };
}

export type AdAlert =
  | { kind: "pub_depense"; key: string; amountCents: number }
  | { kind: "pub_cout_lead"; key: string; amountCents: number }
  | { kind: "pub_refusee"; key: string; count: number };

/** Alertes à envoyer maintenant (sans les marqueurs : `runAdsMonitor` filtre ce qui est déjà parti). */
export async function computeAdAlerts(
  db: DbOrTx,
  input: { today: string; thresholdCents: number; statuses: readonly AdStatus[] },
): Promise<AdAlert[]> {
  const alerts: AdAlert[] = [];
  const today = await spendAndLeads(db, input.today, input.today);
  if (input.thresholdCents > 0 && today.spendCents > input.thresholdCents) {
    alerts.push({ kind: "pub_depense", key: `depense:${input.today}`, amountCents: today.spendCents });
  }

  const past = await spendAndLeads(db, addDays(input.today, -CPL_WINDOW_DAYS), addDays(input.today, -1));
  if (past.leads >= CPL_MIN_LEADS && past.spendCents > 0) {
    const avg = past.spendCents / past.leads;
    // Sans lead aujourd'hui, la dépense du jour sert de coût « par lead » (déjà au moins 2 × la moyenne).
    const current = today.leads > 0 ? today.spendCents / today.leads : today.spendCents;
    if (current >= 2 * avg && today.spendCents > 0) {
      alerts.push({ kind: "pub_cout_lead", key: `cout_lead:${input.today}`, amountCents: Math.round(current) });
    }
  }

  const problems = input.statuses.filter((s) => (PROBLEM_STATUSES as readonly string[]).includes(s.effectiveStatus));
  if (problems.length > 0) {
    // Une alerte par pub et par statut : la clé liste les pubs concernées, triées.
    const key = `refus:${problems.map((p) => `${p.id}=${p.effectiveStatus}`).sort().join(",")}`.slice(0, 500);
    alerts.push({ kind: "pub_refusee", key, count: problems.length });
  }
  return alerts;
}

// ---------------------------------------------------------------------------
// Passage horaire
// ---------------------------------------------------------------------------

export type MonitorResult =
  | { status: "arrete" | "non_configure" }
  | { status: "erreur_acces"; message: string }
  | { status: "ok"; snapshots: number; alerts: number; report: boolean };

export async function runAdsMonitor(deps: PubDeps): Promise<MonitorResult> {
  const now = deps.now();
  const control = await getAgentControl(deps.db, PUB_AGENT, now);
  if (!control.enabled) return { status: "arrete" };
  const settings = await getSetting(deps.db, "publicite");
  if (!settings.compteId || !deps.adsConfigured) return { status: "non_configure" };
  const { fuseau } = await getSetting(deps.db, "horaires");
  const today = localDate(now, fuseau);
  const notify = { db: deps.db, telegram: deps.telegram, whatsapp: deps.whatsapp, appUrl: deps.appUrl, reportError: deps.reportError };

  let snapshots: number;
  let statuses: AdStatus[];
  try {
    snapshots = await storeAdSnapshots(deps.db, await deps.ads.fetchDailyAdInsights(settings.compteId, addDays(today, -SYNC_PAST_DAYS), today));
    statuses = await deps.ads.fetchAdStatuses(settings.compteId);
  } catch (err) {
    if (!(err instanceof MetaPermissionError)) throw err; // passager : Inngest réessaie
    // Accès refusé ou réglage faux : une ligne rouge et un message par jour, pas à chaque heure.
    const key = `acces:${today}`;
    if (!(await markerExists(deps.db, "erreur", key))) {
      await logAgentRun(deps.db, { agent: PUB_AGENT, step: "erreur", input: { cle: key }, status: "erreur", error: err.message, simulated: control.simulation });
      await notifyOwners(notify, { kind: "erreur_agent", path: "/agents" });
    }
    return { status: "erreur_acces", message: err.message };
  }

  let sent = 0;
  for (const alert of await computeAdAlerts(deps.db, { today, thresholdCents: settings.seuilDepenseJourCents, statuses })) {
    if (await markerExists(deps.db, "alerte", alert.key)) continue;
    await notifyOwners(notify, {
      kind: alert.kind,
      path: "/publicite",
      ...(alert.kind === "pub_refusee" ? { count: alert.count } : { amountCents: alert.amountCents }),
    });
    await mark(deps.db, "alerte", alert.key, { type: alert.kind }, control.simulation);
    sent += 1;
  }

  let report = false;
  const hour = wallClockInTimeZone(now, fuseau).hour;
  const yesterday = addDays(today, -1);
  if (hour >= settings.heureRapport && !(await markerExists(deps.db, "rapport", `rapport:${yesterday}`))) {
    const stats = await dailyAdReport(deps.db, yesterday, fuseau);
    await notifyOwners(notify, { kind: "pub_rapport", pub: stats, path: "/publicite" });
    await mark(deps.db, "rapport", `rapport:${yesterday}`, stats, control.simulation);
    report = true;
  }
  return { status: "ok", snapshots, alerts: sent, report };
}
