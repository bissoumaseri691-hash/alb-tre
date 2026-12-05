import "server-only";
import { z } from "zod";
import { env } from "@/lib/env";
import {
  DEFAULT_META_GRAPH_VERSION,
  GRAPH_HOST,
  GraphErrorSchema,
  MetaGraphError,
  MetaPermissionError,
  VERSION_RE,
  classifyGraphError,
} from "./graph";
import { computeAppSecretProof } from "./signature";

/**
 * Lecture des résultats publicitaires (agent 4, SPEC « Agent 4 — Publicité Meta »), en lecture
 * seule (permission `ads_read`). Documentation officielle vérifiée le 5 décembre 2026 :
 * - https://developers.facebook.com/docs/marketing-api/reference/ad-account/insights/ :
 *   GET /act_{ad_account_id}/insights ; `level` = ad | adset | campaign | account ;
 *   `time_increment` = 1 (un résultat par jour) ; `time_range` = {"since":"AAAA-MM-JJ","until":"AAAA-MM-JJ"} ;
 *   champs `campaign_id`, `campaign_name`, `adset_id`, `adset_name`, `ad_id`, `ad_name`, `spend`,
 *   `impressions`, `clicks`, `actions` (liste { action_type, value }), `account_currency`,
 *   `date_start`, `date_stop` ; valeurs numériques renvoyées en CHAÎNES (« 5339.5 »).
 * - https://developers.facebook.com/docs/marketing-api/reference/ads-action-stats : leads des
 *   formulaires instantanés = `leadgen_grouped` (« On-Facebook leads coming from Messenger and
 *   Instant Forms ») ; `lead` compte aussi les leads hors Facebook.
 * - https://developers.facebook.com/docs/marketing-api/reference/adgroup/ : `effective_status`
 *   (ACTIVE, PAUSED, DELETED, PENDING_REVIEW, DISAPPROVED, PREAPPROVED, PENDING_BILLING_INFO,
 *   CAMPAIGN_PAUSED, ARCHIVED, ADSET_PAUSED, IN_PROCESS, WITH_ISSUES) ; `ad_review_feedback`
 *   (`global` : motifs de refus).
 * - https://developers.facebook.com/docs/graph-api/changelog : v27.0 (4 novembre 2026).
 *
 * Le jeton (`META_ADS_ACCESS_TOKEN`, utilisateur système) n'apparaît jamais dans un journal ni
 * dans un message d'erreur.
 */

export type AdInsightRow = {
  date: string;
  campaignId: string | null;
  campaignName: string | null;
  adsetId: string | null;
  adsetName: string | null;
  adId: string;
  adName: string | null;
  spendCents: number;
  impressions: number;
  clicks: number;
  leads: number;
  currency: string | null;
};

export type AdStatus = {
  id: string;
  name: string | null;
  effectiveStatus: string;
  /** Motifs de refus donnés par Meta (texte de Meta, affiché tel quel). */
  reasons: string[];
};

/** Textes d'une pub (champs du « creative »), pour inspirer des variantes. */
export type AdCreativeText = { adName: string | null; primaryText: string | null; headline: string | null; description: string | null };

export interface MetaAdsClient {
  /** Textes de la pub : `creative{body,title,object_story_spec}` (link_data : message, name, description). */
  fetchAdCreativeText(adId: string): Promise<AdCreativeText>;
  /** Résultats par pub et par jour, du `since` au `until` inclus (dates du fuseau du compte). */
  fetchDailyAdInsights(accountId: string, since: string, until: string): Promise<AdInsightRow[]>;
  /** Pubs du compte avec leur statut effectif. */
  fetchAdStatuses(accountId: string): Promise<AdStatus[]>;
}

/** Ordre de préférence des types d'action comptés comme « leads » (le premier présent gagne). */
export const LEAD_ACTION_TYPES = ["leadgen_grouped", "onsite_conversion.lead_grouped", "lead"] as const;

export const INSIGHT_FIELDS = [
  "campaign_id",
  "campaign_name",
  "adset_id",
  "adset_name",
  "ad_id",
  "ad_name",
  "spend",
  "impressions",
  "clicks",
  "actions",
  "account_currency",
  "date_start",
  "date_stop",
] as const;

/**
 * Montant de Meta (« 5339.5 », dans la devise du compte) → centimes, sans passer par un flottant.
 * Au-delà de deux décimales : arrondi au centime le plus proche.
 */
export function moneyToCents(value: string | number | null | undefined): number {
  const text = String(value ?? "0").trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!m) return 0;
  const frac = (m[2] ?? "").padEnd(3, "0");
  const cents = Number(m[1]) * 100 + Number(frac.slice(0, 2));
  return Number(frac[2]) >= 5 ? cents + 1 : cents;
}

function toInt(value: string | number | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

const ActionSchema = z.object({ action_type: z.string(), value: z.union([z.string(), z.number()]) });

export function leadsFromActions(actions: ReadonlyArray<{ action_type: string; value: string | number }> | null | undefined): number {
  if (!actions?.length) return 0;
  for (const type of LEAD_ACTION_TYPES) {
    const found = actions.find((a) => a.action_type === type);
    if (found) return toInt(found.value);
  }
  return 0;
}

const Id = z.union([z.string(), z.number()]).transform((v) => String(v));
const OptText = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((v) => (v === null || v === undefined || v === "" ? null : String(v)));
const Num = z.union([z.string(), z.number()]).nullish();

const InsightSchema = z.object({
  date_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  ad_id: Id,
  ad_name: OptText,
  adset_id: OptText,
  adset_name: OptText,
  campaign_id: OptText,
  campaign_name: OptText,
  spend: Num,
  impressions: Num,
  clicks: Num,
  actions: z.array(ActionSchema).nullish(),
  account_currency: OptText,
});

const PageSchema = z.object({ data: z.array(z.unknown()), paging: z.object({ next: z.string().nullish() }).nullish() });

const AdSchema = z.object({
  id: Id,
  name: OptText,
  effective_status: z.string(),
  ad_review_feedback: z.object({ global: z.record(z.string(), z.string()).nullish() }).nullish(),
});

const CreativeSchema = z.object({
  name: z.string().nullish(),
  creative: z
    .object({
      body: z.string().nullish(),
      title: z.string().nullish(),
      object_story_spec: z
        .object({ link_data: z.object({ message: z.string().nullish(), name: z.string().nullish(), description: z.string().nullish() }).nullish() })
        .nullish(),
    })
    .nullish(),
});

export function parseInsightRow(json: unknown): AdInsightRow | null {
  const parsed = InsightSchema.safeParse(json);
  if (!parsed.success) return null;
  const r = parsed.data;
  return {
    date: r.date_start,
    campaignId: r.campaign_id,
    campaignName: r.campaign_name,
    adsetId: r.adset_id,
    adsetName: r.adset_name,
    adId: r.ad_id,
    adName: r.ad_name,
    spendCents: moneyToCents(r.spend ?? "0"),
    impressions: toInt(r.impressions),
    clicks: toInt(r.clicks),
    leads: leadsFromActions(r.actions),
    currency: r.account_currency,
  };
}

const ACCOUNT_ID_RE = /^\d{1,25}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PAGES = 20;
const DEFAULT_TIMEOUT_MS = 15_000;

export type MetaAdsClientOptions = {
  fetch?: typeof fetch;
  version?: string;
  /** Jeton d'utilisateur système ; défaut : META_ADS_ACCESS_TOKEN (lu à l'appel). */
  accessToken?: string;
  appSecret?: string | null;
  timeoutMs?: number;
};

/** Jeton présent : l'agent 4 peut lire les résultats. */
export function isMetaAdsConfigured(): boolean {
  return Boolean(env().META_ADS_ACCESS_TOKEN);
}

function configError(message: string): MetaPermissionError {
  return new MetaPermissionError(message, { httpStatus: null, code: null, subcode: null, fbtraceId: null });
}

export function createMetaAdsClient(opts: MetaAdsClientOptions = {}): MetaAdsClient {
  const fetchImpl = opts.fetch ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  function credentials() {
    const version = opts.version || env().META_GRAPH_VERSION || DEFAULT_META_GRAPH_VERSION;
    if (!VERSION_RE.test(version)) throw configError(`Version de l'API Graph invalide : « ${version} » (format attendu : v27.0).`);
    const accessToken = opts.accessToken ?? env().META_ADS_ACCESS_TOKEN ?? "";
    if (!accessToken) throw configError("Jeton META_ADS_ACCESS_TOKEN absent : la lecture des résultats publicitaires est impossible.");
    const appSecret = opts.appSecret === undefined ? env().META_APP_SECRET || null : opts.appSecret;
    return { version, accessToken, appSecret };
  }

  /** Une requête GET : JSON validé comme non-erreur, ou erreur classée (jamais le jeton). */
  async function getJson(url: URL, what: string): Promise<unknown> {
    const { accessToken, appSecret } = credentials();
    const secrets = [accessToken, appSecret];
    {
      let response: Response;
      try {
        response = await fetchImpl(url, { method: "GET", headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
      } catch (error) {
        const isTimeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        throw new MetaGraphError(
          isTimeout ? `API Marketing de Meta : délai de ${timeoutMs} ms dépassé (${what}).` : `API Marketing de Meta injoignable (${what}).`,
          { httpStatus: null, code: null, subcode: null, fbtraceId: null },
        );
      }
      let json: unknown = null;
      try {
        json = JSON.parse(await response.text()) as unknown;
      } catch {
        json = null;
      }
      const graphError = GraphErrorSchema.safeParse(json);
      if (!response.ok || graphError.success) {
        throw classifyGraphError(
          response.status,
          graphError.success ? graphError.data.error : null,
          secrets,
          `Lecture des résultats publicitaires refusée par Meta (${what})`,
          "Vérifier le jeton d'utilisateur système (permission ads_read), son accès au compte publicitaire et l'identifiant du compte (Réglages > Publicité).",
        );
      }
      return json;
    }
  }

  /** Lit toutes les pages d'une liste (lien `paging.next` de Meta, limité à 20 pages). */
  async function getAll(first: URL, what: string): Promise<unknown[]> {
    const out: unknown[] = [];
    let url: URL | null = first;
    for (let page = 0; url && page < MAX_PAGES; page++) {
      const parsed = PageSchema.safeParse(await getJson(url, what));
      if (!parsed.success) {
        throw new MetaGraphError(`API Marketing de Meta : réponse inattendue (${what}).`, { httpStatus: null, code: null, subcode: null, fbtraceId: null });
      }
      out.push(...parsed.data.data);
      const next = parsed.data.paging?.next ?? null;
      // Le lien suivant porte le jeton : il n'est suivi que vers l'hôte de Meta.
      url = next && next.startsWith(`${GRAPH_HOST}/`) ? new URL(next) : null;
    }
    return out;
  }

  function baseUrl(path: string): URL {
    const { version, accessToken, appSecret } = credentials();
    const url = new URL(`${GRAPH_HOST}/${version}/${path}`);
    url.searchParams.set("access_token", accessToken);
    if (appSecret) url.searchParams.set("appsecret_proof", computeAppSecretProof(accessToken, appSecret));
    return url;
  }

  return {
    async fetchAdCreativeText(adId) {
      if (!ACCOUNT_ID_RE.test(adId)) throw configError("Identifiant de pub invalide (chiffres).");
      const url = baseUrl(adId);
      url.searchParams.set("fields", "name,creative{body,title,object_story_spec}");
      const parsed = CreativeSchema.safeParse(await getJson(url, "texte d'une pub"));
      if (!parsed.success) return { adName: null, primaryText: null, headline: null, description: null };
      const c = parsed.data.creative;
      const link = c?.object_story_spec?.link_data;
      const clip = (v: string | null | undefined, max: number) => (v && v.trim() ? v.trim().slice(0, max) : null);
      return {
        adName: clip(parsed.data.name, 200),
        primaryText: clip(link?.message ?? c?.body, 1000),
        headline: clip(link?.name ?? c?.title, 200),
        description: clip(link?.description, 300),
      };
    },

    async fetchDailyAdInsights(accountId, since, until) {
      if (!ACCOUNT_ID_RE.test(accountId)) throw configError("Identifiant de compte publicitaire invalide (chiffres, sans « act_ »).");
      if (!DATE_RE.test(since) || !DATE_RE.test(until)) throw configError("Dates de lecture invalides.");
      const url = baseUrl(`act_${accountId}/insights`);
      url.searchParams.set("level", "ad");
      url.searchParams.set("time_increment", "1");
      url.searchParams.set("time_range", JSON.stringify({ since, until }));
      url.searchParams.set("fields", INSIGHT_FIELDS.join(","));
      url.searchParams.set("limit", "500");
      const rows = await getAll(url, "résultats par pub");
      const out: AdInsightRow[] = [];
      for (const raw of rows) {
        const row = parseInsightRow(raw);
        if (row) out.push(row);
      }
      return out;
    },

    async fetchAdStatuses(accountId) {
      if (!ACCOUNT_ID_RE.test(accountId)) throw configError("Identifiant de compte publicitaire invalide (chiffres, sans « act_ »).");
      const url = baseUrl(`act_${accountId}/ads`);
      url.searchParams.set("fields", "id,name,effective_status,ad_review_feedback");
      url.searchParams.set("limit", "200");
      const rows = await getAll(url, "statut des pubs");
      const out: AdStatus[] = [];
      for (const raw of rows) {
        const parsed = AdSchema.safeParse(raw);
        if (!parsed.success) continue;
        out.push({
          id: parsed.data.id,
          name: parsed.data.name,
          effectiveStatus: parsed.data.effective_status,
          reasons: Object.values(parsed.data.ad_review_feedback?.global ?? {}).map((r) => r.slice(0, 300)),
        });
      }
      return out;
    },
  };
}

/** Faux client pour les tests : renvoie les lignes données, filtre par dates. */
export function createFakeMetaAdsClient(data: {
  insights?: AdInsightRow[];
  ads?: AdStatus[];
  creatives?: Record<string, AdCreativeText>;
  fail?: Error;
}): MetaAdsClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async fetchAdCreativeText(adId) {
      calls.push(`creative:${adId}`);
      if (data.fail) throw data.fail;
      return data.creatives?.[adId] ?? { adName: null, primaryText: null, headline: null, description: null };
    },
    async fetchDailyAdInsights(accountId, since, until) {
      calls.push(`insights:${accountId}:${since}:${until}`);
      if (data.fail) throw data.fail;
      return (data.insights ?? []).filter((r) => r.date >= since && r.date <= until);
    },
    async fetchAdStatuses(accountId) {
      calls.push(`ads:${accountId}`);
      if (data.fail) throw data.fail;
      return data.ads ?? [];
    },
  };
}
