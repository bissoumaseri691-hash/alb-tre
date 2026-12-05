import "server-only";
import { NonRetriableError } from "inngest";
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
  redact,
} from "./graph";
import { computeAppSecretProof } from "./signature";

/**
 * Écriture chez Meta (agent 4, phase 4d), SEULEMENT après une décision humaine : mettre une pub
 * en pause, créer des pubs EN PAUSE, activer une pub par un clic. Jamais de budget, de campagne
 * ni de moyen de paiement. Permission `ads_management` (même jeton d'utilisateur système que la
 * lecture, `META_ADS_ACCESS_TOKEN`). Documentation officielle lue le 5 décembre 2026 (v27.0) :
 * - https://developers.facebook.com/docs/marketing-api/reference/adgroup/ : mise à jour par
 *   POST /{ad_id} ; statuts ACTIVE, PAUSED (DELETED, ARCHIVED) ; `adset_id` lisible, non modifiable ;
 *   `execution_options=["validate_only"]` : Meta vérifie la requête SANS rien créer.
 * - https://developers.facebook.com/docs/marketing-api/reference/ad-account/ads/ : création par
 *   POST /act_{id}/ads avec `name`, `adset_id`, `creative` (identifiant OU spécification avec
 *   `object_story_spec`) et `status` (ACTIVE ou PAUSED seulement à la création) ; réponse `id`.
 *   Une nouvelle pub passe d'abord en examen (PENDING_REVIEW).
 * - https://developers.facebook.com/docs/marketing-api/reference/ad-creative-link-data/ :
 *   `link_data` = `message` (texte principal), `name` (titre), `description`, `link`,
 *   `image_hash` OU `picture` (jamais les deux), `call_to_action`.
 * - https://developers.facebook.com/docs/marketing-api/reference/ad-campaign/ et
 *   …/ad-campaign-group/ : `daily_budget` / `lifetime_budget` (chaînes numériques, dans la devise
 *   du compte, en sous-unité : centimes pour l'euro, comme `bid_amount`) ; budget soit sur la
 *   campagne, soit sur l'ensemble de pubs, jamais les deux.
 * Points à confirmer au premier essai sur un compte de test (`docs/meta-publicite.md`) : le nom du
 * paramètre de statut en mise à jour (`status` ; un ancien exemple montre `adgroup_status`).
 *
 * Le jeton part dans le CORPS de la requête (jamais dans l'adresse) et n'apparaît dans aucun
 * message d'erreur.
 */

export type WritableStatus = "PAUSED" | "ACTIVE";

/** Spécification de pub « image + lien » recopiée d'une pub existante (liste blanche de champs). */
export type CopyableStorySpec = {
  page_id: string;
  instagram_user_id?: string;
  link_data: {
    link: string;
    message?: string;
    name?: string;
    description?: string;
    image_hash?: string;
    picture?: string;
    call_to_action?: { type: string; value?: { lead_gen_form_id?: string; link?: string } };
  };
};

export type AdForCopy = {
  adsetId: string | null;
  /** Spécification recopiable, ou null avec la raison. */
  spec: CopyableStorySpec | null;
  unsupported: string | null;
};

export type AdBudget = {
  /** Budget quotidien en centimes (ensemble de pubs, sinon campagne) ; null s'il n'y en a pas. */
  dailyCents: number | null;
  lifetimeCents: number | null;
  level: "ensemble" | "campagne" | null;
};

export interface MetaAdsWriter {
  setAdStatus(adId: string, status: WritableStatus): Promise<void>;
  fetchAdForCopy(adId: string): Promise<AdForCopy>;
  /** Pubs d'un ensemble (identifiant et nom), pour ne jamais créer deux fois la même. */
  listAdSetAds(adsetId: string): Promise<Array<{ id: string; name: string | null }>>;
  /** Crée une pub EN PAUSE ; `validateOnly` : Meta vérifie sans rien créer (id null). */
  createPausedAd(accountId: string, input: { name: string; adsetId: string; spec: CopyableStorySpec }, opts: { validateOnly: boolean }): Promise<{ id: string | null }>;
  fetchAdBudget(adId: string): Promise<AdBudget>;
}

/** Requête refusée par Meta pour son contenu (paramètre invalide, pub en examen…) : réessayer ne sert à rien. */
export class MetaWriteRejectedError extends NonRetriableError {
  constructor(message: string) {
    super(message);
    this.name = "MetaWriteRejectedError";
  }
}

const ID_RE = /^\d{1,25}$/;
/** Limitation de débit (documentation « error handling ») : jamais traitée comme un refus définitif. */
const TRANSIENT_HINT_CODES = new Set([1, 2, 4, 17, 32, 341, 368, 613]);
const DEFAULT_TIMEOUT_MS = 20_000;
const NO_DETAILS = { httpStatus: null, code: null, subcode: null, fbtraceId: null };

function configError(message: string): MetaPermissionError {
  return new MetaPermissionError(message, NO_DETAILS);
}

const Id = z.union([z.string(), z.number()]).transform((v) => String(v));
const OptStr = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((v) => (v === null || v === undefined || String(v).trim() === "" ? undefined : String(v)));

const LinkDataSchema = z.looseObject({
  link: OptStr,
  message: OptStr,
  name: OptStr,
  description: OptStr,
  image_hash: OptStr,
  picture: OptStr,
  child_attachments: z.array(z.unknown()).nullish(),
  call_to_action: z
    .looseObject({
      type: z.string(),
      value: z.looseObject({ lead_gen_form_id: OptStr, link: OptStr }).nullish(),
    })
    .nullish(),
});

const StorySpecSchema = z.looseObject({
  page_id: OptStr,
  instagram_user_id: OptStr,
  instagram_actor_id: OptStr,
  link_data: LinkDataSchema.nullish(),
  video_data: z.unknown().optional(),
  photo_data: z.unknown().optional(),
  template_data: z.unknown().optional(),
});

const AdCopySchema = z.object({
  adset_id: OptStr,
  creative: z.looseObject({ object_story_spec: StorySpecSchema.nullish(), asset_feed_spec: z.unknown().optional() }).nullish(),
});

/**
 * Spécification recopiable d'une pub : seulement une pub « image + lien » (y compris formulaire
 * instantané), champs en liste blanche (les champs en lecture seule de Meta ne sont jamais renvoyés).
 */
export function copyableSpec(json: unknown): AdForCopy {
  const parsed = AdCopySchema.safeParse(json);
  if (!parsed.success) return { adsetId: null, spec: null, unsupported: "Réponse de Meta illisible pour cette pub." };
  const adsetId = parsed.data.adset_id ?? null;
  const creative = parsed.data.creative;
  const oss = creative?.object_story_spec;
  const manual = (why: string) => ({ adsetId, spec: null, unsupported: `${why} : créez les variantes à la main dans le Gestionnaire de publicités.` });
  if (!adsetId) return manual("Ensemble de pubs introuvable");
  if (creative?.asset_feed_spec) return manual("Pub à création dynamique");
  if (!oss) return manual("Pub publiée à partir d'une publication existante");
  if (oss.video_data || oss.template_data || oss.photo_data) return manual("Pub vidéo, photo seule ou catalogue");
  const ld = oss.link_data;
  if (!ld || !ld.link) return manual("Pub sans lien");
  if (ld.child_attachments?.length) return manual("Pub carrousel");
  if (!oss.page_id) return manual("Page Facebook de la pub introuvable");
  const image = ld.image_hash ? { image_hash: ld.image_hash } : ld.picture ? { picture: ld.picture } : {};
  const cta = ld.call_to_action
    ? {
        type: ld.call_to_action.type,
        ...(ld.call_to_action.value && (ld.call_to_action.value.lead_gen_form_id || ld.call_to_action.value.link)
          ? {
              value: {
                ...(ld.call_to_action.value.lead_gen_form_id ? { lead_gen_form_id: ld.call_to_action.value.lead_gen_form_id } : {}),
                ...(ld.call_to_action.value.link ? { link: ld.call_to_action.value.link } : {}),
              },
            }
          : {}),
      }
    : undefined;
  const instagram = oss.instagram_user_id ?? oss.instagram_actor_id;
  return {
    adsetId,
    unsupported: null,
    spec: {
      page_id: oss.page_id,
      ...(instagram ? { instagram_user_id: instagram } : {}),
      link_data: {
        link: ld.link,
        ...(ld.message ? { message: ld.message } : {}),
        ...(ld.name ? { name: ld.name } : {}),
        ...(ld.description ? { description: ld.description } : {}),
        ...image,
        ...(cta ? { call_to_action: cta } : {}),
      },
    },
  };
}

/** Même spécification, textes remplacés par ceux d'une variante validée (description retirée si vide). */
export function withVariantText(spec: CopyableStorySpec, v: { titre: string; texte: string; description?: string | null }): CopyableStorySpec {
  const rest = { ...spec.link_data };
  delete rest.description;
  return {
    ...spec,
    link_data: { ...rest, message: v.texte, name: v.titre, ...(v.description ? { description: v.description } : {}) },
  };
}

/** Montant de budget de Meta (chaîne d'entiers, sous-unité de la devise) → centimes ; 0 ou illisible → null. */
export function budgetCents(value: unknown): number | null {
  const text = String(value ?? "").trim();
  if (!/^\d{1,12}$/.test(text)) return null;
  const n = Number(text);
  return n > 0 ? n : null;
}

const BudgetSchema = z.object({
  adset: z.looseObject({ daily_budget: z.unknown().optional(), lifetime_budget: z.unknown().optional() }).nullish(),
  campaign: z.looseObject({ daily_budget: z.unknown().optional(), lifetime_budget: z.unknown().optional() }).nullish(),
});

export function parseAdBudget(json: unknown): AdBudget {
  const parsed = BudgetSchema.safeParse(json);
  if (!parsed.success) return { dailyCents: null, lifetimeCents: null, level: null };
  const a = parsed.data.adset;
  const c = parsed.data.campaign;
  const adsetDaily = budgetCents(a?.daily_budget);
  const adsetLifetime = budgetCents(a?.lifetime_budget);
  if (adsetDaily !== null || adsetLifetime !== null) return { dailyCents: adsetDaily, lifetimeCents: adsetLifetime, level: "ensemble" };
  const campDaily = budgetCents(c?.daily_budget);
  const campLifetime = budgetCents(c?.lifetime_budget);
  if (campDaily !== null || campLifetime !== null) return { dailyCents: campDaily, lifetimeCents: campLifetime, level: "campagne" };
  return { dailyCents: null, lifetimeCents: null, level: null };
}

export type MetaAdsWriterOptions = {
  fetch?: typeof fetch;
  version?: string;
  accessToken?: string;
  appSecret?: string | null;
  timeoutMs?: number;
};

export function createMetaAdsWriter(opts: MetaAdsWriterOptions = {}): MetaAdsWriter {
  const fetchImpl = opts.fetch ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  function credentials() {
    const version = opts.version || env().META_GRAPH_VERSION || DEFAULT_META_GRAPH_VERSION;
    if (!VERSION_RE.test(version)) throw configError(`Version de l'API Graph invalide : « ${version} » (format attendu : v27.0).`);
    const accessToken = opts.accessToken ?? env().META_ADS_ACCESS_TOKEN ?? "";
    if (!accessToken) throw configError("Jeton META_ADS_ACCESS_TOKEN absent : aucune écriture chez Meta possible.");
    const appSecret = opts.appSecret === undefined ? env().META_APP_SECRET || null : opts.appSecret;
    return { version, accessToken, appSecret };
  }

  async function call(method: "GET" | "POST", path: string, params: Record<string, string>, what: string): Promise<unknown> {
    const { version, accessToken, appSecret } = credentials();
    const url = new URL(`${GRAPH_HOST}/${version}/${path}`);
    const auth: Record<string, string> = { access_token: accessToken };
    if (appSecret) auth.appsecret_proof = computeAppSecretProof(accessToken, appSecret);
    let init: RequestInit;
    if (method === "GET") {
      // Lecture : paramètres dans l'adresse (forme documentée), jamais journalisée.
      for (const [k, v] of Object.entries({ ...params, ...auth })) url.searchParams.set(k, v);
      init = { method, headers: { accept: "application/json" } };
    } else {
      init = {
        method,
        headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ ...params, ...auth }).toString(),
      };
    }
    let response: Response;
    try {
      response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new MetaGraphError(`API Marketing de Meta injoignable ou trop lente (${what}).`, NO_DETAILS);
    }
    let json: unknown = null;
    try {
      json = JSON.parse(await response.text()) as unknown;
    } catch {
      json = null;
    }
    const graphError = GraphErrorSchema.safeParse(json);
    if (!response.ok || graphError.success) {
      const err = graphError.success ? graphError.data.error : null;
      const secrets = [accessToken, appSecret];
      // « Paramètre invalide » (code 100) : contenu refusé par Meta, définitif, avec son message.
      if (response.status === 400 && err?.code === 100 && err.is_transient !== true) {
        throw new MetaWriteRejectedError(`Meta a refusé la demande (${what}) : ${redact(err.message ?? "paramètre invalide", secrets)}`);
      }
      const classified = classifyGraphError(
        response.status,
        err,
        secrets,
        `Écriture refusée par Meta (${what})`,
        "Vérifier que le jeton d'utilisateur système a la permission ads_management et l'accès au compte publicitaire.",
      );
      // Autre refus 400 hors limitation : définitif aussi.
      if (classified instanceof MetaGraphError && response.status === 400 && err !== null && err.is_transient !== true && !(err.code !== undefined && TRANSIENT_HINT_CODES.has(err.code))) {
        throw new MetaWriteRejectedError(`Meta a refusé la demande (${what}) : ${redact(err.message ?? "requête invalide", secrets)}`);
      }
      throw classified;
    }
    return json;
  }

  return {
    async setAdStatus(adId, status) {
      if (!ID_RE.test(adId)) throw configError("Identifiant de pub invalide (chiffres).");
      await call("POST", adId, { status }, status === "PAUSED" ? "mise en pause d'une pub" : "activation d'une pub");
    },

    async fetchAdForCopy(adId) {
      if (!ID_RE.test(adId)) throw configError("Identifiant de pub invalide (chiffres).");
      return copyableSpec(await call("GET", adId, { fields: "adset_id,creative{object_story_spec,asset_feed_spec}" }, "lecture de la pub source"));
    },

    async listAdSetAds(adsetId) {
      if (!ID_RE.test(adsetId)) throw configError("Identifiant d'ensemble de pubs invalide (chiffres).");
      const json = await call("GET", `${adsetId}/ads`, { fields: "id,name", limit: "200" }, "pubs de l'ensemble");
      const parsed = z.object({ data: z.array(z.object({ id: Id, name: z.string().nullish() })) }).safeParse(json);
      return parsed.success ? parsed.data.data.map((a) => ({ id: a.id, name: a.name ?? null })) : [];
    },

    async createPausedAd(accountId, input, { validateOnly }) {
      if (!ID_RE.test(accountId)) throw configError("Identifiant de compte publicitaire invalide (chiffres, sans « act_ »).");
      if (!ID_RE.test(input.adsetId)) throw configError("Identifiant d'ensemble de pubs invalide (chiffres).");
      const params: Record<string, string> = {
        name: input.name,
        adset_id: input.adsetId,
        creative: JSON.stringify({ name: input.name, object_story_spec: input.spec }),
        // Toujours en pause : l'activation est un clic humain, budget vérifié.
        status: "PAUSED",
      };
      if (validateOnly) params.execution_options = JSON.stringify(["validate_only"]);
      const json = await call("POST", `act_${accountId}/ads`, params, validateOnly ? "vérification d'une pub (rien n'est créé)" : "création d'une pub en pause");
      const parsed = z.looseObject({ id: Id.optional() }).safeParse(json);
      return { id: validateOnly ? null : parsed.success && parsed.data.id ? parsed.data.id : null };
    },

    async fetchAdBudget(adId) {
      if (!ID_RE.test(adId)) throw configError("Identifiant de pub invalide (chiffres).");
      return parseAdBudget(await call("GET", adId, { fields: "adset{daily_budget,lifetime_budget},campaign{daily_budget,lifetime_budget}" }, "budget de la pub"));
    },
  };
}

/** Faux client pour les tests : garde les appels, renvoie les données fournies. */
export function createFakeMetaAdsWriter(data: {
  sources?: Record<string, AdForCopy>;
  adsetAds?: Record<string, Array<{ id: string; name: string | null }>>;
  budgets?: Record<string, AdBudget>;
  fail?: Error;
  /** Échec sur la N-ième création (1 = la première). */
  failOnCreate?: { at: number; error: Error };
}): MetaAdsWriter & { calls: string[]; created: Array<{ name: string; adsetId: string; spec: CopyableStorySpec; validateOnly: boolean }> } {
  const calls: string[] = [];
  const created: Array<{ name: string; adsetId: string; spec: CopyableStorySpec; validateOnly: boolean }> = [];
  let creations = 0;
  let nextId = 900_000;
  return {
    calls,
    created,
    async setAdStatus(adId, status) {
      calls.push(`status:${adId}:${status}`);
      if (data.fail) throw data.fail;
    },
    async fetchAdForCopy(adId) {
      calls.push(`source:${adId}`);
      if (data.fail) throw data.fail;
      return data.sources?.[adId] ?? { adsetId: null, spec: null, unsupported: "Pub introuvable." };
    },
    async listAdSetAds(adsetId) {
      calls.push(`adset-ads:${adsetId}`);
      if (data.fail) throw data.fail;
      return data.adsetAds?.[adsetId] ?? [];
    },
    async createPausedAd(accountId, input, { validateOnly }) {
      creations += 1;
      calls.push(`create:${accountId}:${input.adsetId}:${validateOnly ? "verif" : "reel"}`);
      if (data.fail) throw data.fail;
      if (data.failOnCreate && data.failOnCreate.at === creations) throw data.failOnCreate.error;
      created.push({ name: input.name, adsetId: input.adsetId, spec: input.spec, validateOnly });
      if (validateOnly) return { id: null };
      const id = String(nextId++);
      (data.adsetAds ??= {})[input.adsetId] = [...(data.adsetAds[input.adsetId] ?? []), { id, name: input.name }];
      return { id };
    },
    async fetchAdBudget(adId) {
      calls.push(`budget:${adId}`);
      if (data.fail) throw data.fail;
      return data.budgets?.[adId] ?? { dailyCents: null, lifetimeCents: null, level: null };
    },
  };
}
