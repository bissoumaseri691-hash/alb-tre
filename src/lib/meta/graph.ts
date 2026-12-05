import "server-only";
import { NonRetriableError } from "inngest";
import { z } from "zod";
import { env, requireEnv } from "@/lib/env";
import { computeAppSecretProof } from "./signature";

/**
 * Client minimal de l'API Graph de Meta : lecture d'un lead à partir de son identifiant.
 *
 * Documentation vérifiée (novembre 2026) :
 * - https://developers.facebook.com/docs/marketing-api/guides/lead-ads/retrieving
 *   GET https://graph.facebook.com/v27.0/{leadgen_id} avec un jeton d'accès de Page
 *   (longue durée pour les webhooks) ; réponse : id, created_time (« 2015-02-28T08:49:14+0000 »),
 *   field_data[{ name, values[] }], ad_id, form_id… ; les cases à cocher de mention légale
 *   facultatives ne figurent PAS dans field_data : demander `custom_disclaimer_responses`
 *   ({ checkbox_key, is_checked: "1" | "" }).
 *   Permissions : leads_retrieval, pages_show_list, pages_read_engagement, pages_manage_ads
 *   (+ ads_management pour les champs de niveau publicité ad_id/adset_id/campaign_id ;
 *   pages_manage_metadata pour abonner l'application au webhook de la Page).
 *   Limite : 200 × 24 × nombre de leads créés sur 90 jours, par période de 24 h.
 * - https://developers.facebook.com/docs/graph-api/changelog : dernière version v27.0
 *   (v26.0 publiée le 29 juillet 2026). Surchargeable par META_GRAPH_VERSION.
 * - https://developers.facebook.com/docs/graph-api/guides/error-handling : codes 190/102
 *   (jeton expiré ou invalide), 10 et 200-299 (permission), 3 (fonctionnalité) => action humaine ;
 *   1, 2, 4, 17, 341, 368 (indisponibilité, limitation) => attendre et réessayer.
 * - https://developers.facebook.com/docs/graph-api/securing-requests : `appsecret_proof`.
 *
 * Le jeton est passé en paramètre `access_token` (forme documentée par Meta). L'URL complète
 * n'est donc JAMAIS journalisée ni recopiée dans un message d'erreur.
 */

/** Version stable de l'API Graph vérifiée en novembre 2026 (repli si META_GRAPH_VERSION est absent). */
export const DEFAULT_META_GRAPH_VERSION = "v27.0";

export const GRAPH_HOST = "https://graph.facebook.com";

/** Champs demandés pour un lead. */
export const META_LEAD_FIELDS = [
  "id",
  "created_time",
  "field_data",
  "ad_id",
  "adset_id",
  "campaign_id",
  "form_id",
  "is_organic",
  "platform",
  "custom_disclaimer_responses",
] as const;

export type MetaLead = {
  id: string;
  created_time: string;
  field_data: Array<{ name: string; values: string[] }>;
  ad_id?: string;
  adset_id?: string;
  campaign_id?: string;
  form_id?: string;
  is_organic?: boolean;
  platform?: string;
  custom_disclaimer_responses?: Array<{ checkbox_key: string; is_checked: string | boolean }>;
};

export interface MetaGraphClient {
  fetchLead(leadgenId: string): Promise<MetaLead>;
}

type GraphErrorDetails = {
  httpStatus: number | null;
  code: number | null;
  subcode: number | null;
  fbtraceId: string | null;
};

/**
 * Erreur définitive (jeton expiré, permission manquante, lead inaccessible…) : réessayer ne sert
 * à rien. Hérite de `NonRetriableError` : Inngest arrête les tentatives, l'appelant marque la
 * demande « à traiter par un humain ». Le message ne contient jamais le jeton.
 */
export class MetaPermissionError extends NonRetriableError {
  readonly httpStatus: number | null;
  readonly code: number | null;
  readonly subcode: number | null;
  readonly fbtraceId: string | null;
  constructor(message: string, details: GraphErrorDetails) {
    super(message);
    this.name = "MetaPermissionError";
    this.httpStatus = details.httpStatus;
    this.code = details.code;
    this.subcode = details.subcode;
    this.fbtraceId = details.fbtraceId;
  }
}

/** Erreur passagère (réseau, délai, limitation, 5xx) : Inngest réessaie. */
export class MetaGraphError extends Error {
  readonly httpStatus: number | null;
  readonly code: number | null;
  readonly subcode: number | null;
  readonly fbtraceId: string | null;
  constructor(message: string, details: GraphErrorDetails) {
    super(message);
    this.name = "MetaGraphError";
    this.httpStatus = details.httpStatus;
    this.code = details.code;
    this.subcode = details.subcode;
    this.fbtraceId = details.fbtraceId;
  }
}

export const GraphErrorSchema = z.object({
  error: z.object({
    message: z.string().optional(),
    type: z.string().optional(),
    code: z.number().optional(),
    error_subcode: z.number().optional(),
    fbtrace_id: z.string().optional(),
    is_transient: z.boolean().optional(),
  }),
});
type GraphErrorBody = z.infer<typeof GraphErrorSchema>["error"];

const ScalarToString = z.union([z.string(), z.number(), z.boolean()]).transform((v) => String(v));
const OptionalId = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((v) => (v === null || v === undefined || v === "" ? undefined : String(v)));

const MetaLeadSchema = z.object({
  id: z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative()]).transform((v) => String(v)),
  created_time: z.string().min(1),
  field_data: z
    .array(
      z.object({
        name: z.string(),
        values: z.array(ScalarToString).nullish().transform((v) => v ?? []),
      }),
    )
    .nullish()
    .transform((v) => v ?? []),
  ad_id: OptionalId,
  adset_id: OptionalId,
  campaign_id: OptionalId,
  form_id: OptionalId,
  is_organic: z
    .union([z.boolean(), z.number(), z.string()])
    .nullish()
    .transform((v) => (v === null || v === undefined ? undefined : v === true || v === 1 || v === "1" || v === "true")),
  platform: z
    .string()
    .nullish()
    .transform((v) => v ?? undefined),
  custom_disclaimer_responses: z
    .array(z.object({ checkbox_key: z.string(), is_checked: z.union([z.string(), z.boolean()]) }))
    .nullish()
    .transform((v) => v ?? undefined),
});

/** Validation Zod d'une réponse « lead » de l'API Graph ; supprime les champs `undefined`. */
export function parseMetaLead(json: unknown): MetaLead | null {
  const parsed = MetaLeadSchema.safeParse(json);
  if (!parsed.success) return null;
  const lead: MetaLead = { id: parsed.data.id, created_time: parsed.data.created_time, field_data: parsed.data.field_data };
  const d = parsed.data;
  if (d.ad_id !== undefined) lead.ad_id = d.ad_id;
  if (d.adset_id !== undefined) lead.adset_id = d.adset_id;
  if (d.campaign_id !== undefined) lead.campaign_id = d.campaign_id;
  if (d.form_id !== undefined) lead.form_id = d.form_id;
  if (d.is_organic !== undefined) lead.is_organic = d.is_organic;
  if (d.platform !== undefined) lead.platform = d.platform;
  if (d.custom_disclaimer_responses !== undefined) lead.custom_disclaimer_responses = d.custom_disclaimer_responses;
  return lead;
}

/** Codes d'erreur passagers (attendre et réessayer). */
const TRANSIENT_CODES = new Set([1, 2, 4, 17, 32, 341, 368, 613]);
/** Codes d'erreur d'accès (jeton, permission, objet inaccessible) : action humaine. */
const PERMISSION_CODES = new Set([3, 10, 100, 102, 190]);

function isTransientCode(code: number): boolean {
  // 80000-80014 : limites « Business Use Case ».
  return TRANSIENT_CODES.has(code) || (code >= 80000 && code <= 80014);
}

function isPermissionCode(code: number): boolean {
  return PERMISSION_CODES.has(code) || (code >= 200 && code <= 299);
}

export const VERSION_RE = /^v\d{1,3}\.\d{1,3}$/;
const LEADGEN_ID_RE = /^\d{1,25}$/;
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_ERROR_MESSAGE_LENGTH = 300;

/** Retire toute occurrence d'un secret d'un texte destiné aux journaux. */
export function redact(text: string, secrets: Array<string | null | undefined>): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 4) out = out.split(s).join("[masqué]");
  }
  return out.length > MAX_ERROR_MESSAGE_LENGTH ? `${out.slice(0, MAX_ERROR_MESSAGE_LENGTH)}…` : out;
}

export function classifyGraphError(
  httpStatus: number,
  err: GraphErrorBody | null,
  secrets: Array<string | null | undefined>,
  permissionMessage = "Accès au lead refusé par l'API Graph de Meta",
  permissionHint = "Vérifier le jeton de Page et les permissions (leads_retrieval, accès CRM dans le gestionnaire d'accès aux leads).",
): MetaPermissionError | MetaGraphError {
  const details: GraphErrorDetails = {
    httpStatus,
    code: err?.code ?? null,
    subcode: err?.error_subcode ?? null,
    fbtraceId: err?.fbtrace_id ?? null,
  };
  const ref = [
    `HTTP ${httpStatus}`,
    details.code !== null ? `code ${details.code}` : null,
    details.subcode !== null ? `sous-code ${details.subcode}` : null,
    details.fbtraceId ? `trace ${details.fbtraceId}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  const metaMessage = err?.message ? ` : ${redact(err.message, secrets)}` : "";

  const code = details.code;
  const transient =
    err?.is_transient === true ||
    (code !== null && isTransientCode(code)) ||
    (code === null && (httpStatus === 429 || httpStatus >= 500));
  if (transient) {
    return new MetaGraphError(`API Graph de Meta momentanément indisponible ou limitée (${ref})${metaMessage}`, details);
  }
  const permission =
    (code !== null && isPermissionCode(code)) ||
    err?.type === "OAuthException" ||
    (code === null && (httpStatus === 401 || httpStatus === 403));
  if (permission) {
    return new MetaPermissionError(
      `${permissionMessage} (${ref})${metaMessage}. ${permissionHint}`,
      details,
    );
  }
  if (httpStatus >= 500) {
    return new MetaGraphError(`Erreur serveur de l'API Graph de Meta (${ref})${metaMessage}`, details);
  }
  return new MetaGraphError(`Erreur de l'API Graph de Meta (${ref})${metaMessage}`, details);
}

export type MetaGraphClientOptions = {
  fetch?: typeof fetch;
  /** Version de l'API Graph (« v27.0 ») ; défaut : META_GRAPH_VERSION puis DEFAULT_META_GRAPH_VERSION. */
  version?: string;
  /** Jeton d'accès de Page ; défaut : META_PAGE_ACCESS_TOKEN (lu au moment de l'appel). */
  accessToken?: string;
  /** App Secret pour `appsecret_proof` ; défaut : META_APP_SECRET s'il est défini, `null` pour ne pas l'envoyer. */
  appSecret?: string | null;
  /** Délai maximal d'un appel (ms), 10 s par défaut. */
  timeoutMs?: number;
};

export function createMetaGraphClient(opts: MetaGraphClientOptions = {}): MetaGraphClient {
  const fetchImpl = opts.fetch ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async fetchLead(leadgenId: string): Promise<MetaLead> {
      if (!LEADGEN_ID_RE.test(leadgenId)) {
        throw new MetaPermissionError("Identifiant de lead Meta invalide (chiffres attendus).", {
          httpStatus: null,
          code: null,
          subcode: null,
          fbtraceId: null,
        });
      }
      // Une variable vide vaut absence (|| plutôt que ??).
      const version = opts.version || env().META_GRAPH_VERSION || DEFAULT_META_GRAPH_VERSION;
      if (!VERSION_RE.test(version)) {
        throw new MetaPermissionError(`Version de l'API Graph invalide : « ${version} » (format attendu : v27.0).`, {
          httpStatus: null,
          code: null,
          subcode: null,
          fbtraceId: null,
        });
      }
      const accessToken = opts.accessToken ?? requireEnv("META_PAGE_ACCESS_TOKEN");
      const appSecret = opts.appSecret === undefined ? env().META_APP_SECRET || null : opts.appSecret;
      const secrets = [accessToken, appSecret];

      const url = new URL(`${GRAPH_HOST}/${version}/${leadgenId}`);
      url.searchParams.set("fields", META_LEAD_FIELDS.join(","));
      url.searchParams.set("access_token", accessToken);
      if (appSecret) url.searchParams.set("appsecret_proof", computeAppSecretProof(accessToken, appSecret));

      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: "GET",
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        const isTimeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        // Volontairement sans `cause` : l'erreur réseau d'origine pourrait contenir l'URL (et donc le jeton).
        throw new MetaGraphError(
          isTimeout
            ? `API Graph de Meta : délai de ${timeoutMs} ms dépassé pour le lead ${leadgenId}.`
            : `API Graph de Meta injoignable pour le lead ${leadgenId} (${redact(error instanceof Error ? error.name : "erreur réseau", secrets)}).`,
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
        throw classifyGraphError(response.status, graphError.success ? graphError.data.error : null, secrets);
      }

      const lead = parseMetaLead(json);
      if (!lead) {
        throw new MetaGraphError(`API Graph de Meta : réponse inattendue pour le lead ${leadgenId} (format invalide).`, {
          httpStatus: response.status,
          code: null,
          subcode: null,
          fbtraceId: null,
        });
      }
      if (lead.id !== leadgenId) {
        throw new MetaGraphError(`API Graph de Meta : identifiant du lead renvoyé différent de celui demandé (${leadgenId}).`, {
          httpStatus: response.status,
          code: null,
          subcode: null,
          fbtraceId: null,
        });
      }
      return lead;
    },
  };
}

/** Faux client pour les tests : renvoie une copie des leads fournis, `MetaPermissionError` sinon. */
export function createFakeMetaGraphClient(leads: Record<string, MetaLead>): MetaGraphClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async fetchLead(leadgenId: string): Promise<MetaLead> {
      calls.push(leadgenId);
      const lead = leads[leadgenId];
      if (!lead) {
        throw new MetaPermissionError(`Lead Meta ${leadgenId} introuvable ou inaccessible (faux client).`, {
          httpStatus: 400,
          code: 100,
          subcode: 33,
          fbtraceId: null,
        });
      }
      return structuredClone(lead);
    },
  };
}
