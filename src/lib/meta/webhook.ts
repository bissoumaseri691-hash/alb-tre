import { z } from "zod";

/**
 * Lecture des notifications Webhooks « Page » de Meta, champ `leadgen`.
 *
 * Documentation vérifiée (novembre 2026) :
 * - https://developers.facebook.com/docs/graph-api/webhooks/reference/page/ (champ `leadgen` :
 *   value.leadgen_id, page_id, form_id, adgroup_id, ad_id, created_time)
 * - https://developers.facebook.com/docs/marketing-api/guides/lead-ads/quickstart/webhooks-integration
 *   (exemple : `object: "page"`, `entry[].changes[]` avec `field: "leadgen"` ; dans l'exemple
 *   officiel, les identifiants sont des NOMBRES JSON non entourés de guillemets et
 *   `created_time` est un horodatage Unix en secondes)
 * - https://developers.facebook.com/docs/graph-api/webhooks/getting-started (lots d'au plus
 *   1000 mises à jour, rejeu pendant 36 h en cas d'échec : dédoublonner côté serveur)
 *
 * Un identifiant de lead Meta compte 15 à 17 chiffres : au-delà de 2^53 (16 chiffres), un
 * `JSON.parse` classique le rendrait FAUX sans erreur. On ne le convertit donc jamais en nombre :
 * `parseWebhookJson()` met les identifiants entre guillemets AVANT l'analyse JSON.
 */

/** Une création de lead annoncée par Meta (le contenu du lead se récupère via l'API Graph). */
export type LeadgenChange = {
  leadgenId: string;
  pageId?: string;
  formId?: string;
  adId?: string;
  adgroupId?: string;
  /** Horodatage Unix (secondes) de création du lead. */
  createdTime?: number;
};

/** Notification illisible alors que sa signature est valide : à signaler, inutile de la rejouer. */
export class MetaWebhookPayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MetaWebhookPayloadError";
  }
}

/** Clés d'identifiants Meta à ne jamais laisser devenir des nombres JavaScript. */
const ID_KEYS = ["leadgen_id", "page_id", "form_id", "ad_id", "adgroup_id", "id"] as const;
const ID_NUMBER_RE = new RegExp(`"(${ID_KEYS.join("|")})"(\\s*:\\s*)(-?\\d+)(?=\\s*[,}\\]])`, "g");

/**
 * `JSON.parse` qui préserve les identifiants Meta : tout nombre entier associé à une clé
 * d'identifiant (`leadgen_id`, `page_id`, `form_id`, `ad_id`, `adgroup_id`, `id`) devient une
 * chaîne. Une clé précédée d'une barre oblique inverse (dans une chaîne JSON) n'est pas touchée.
 * Lève une `MetaWebhookPayloadError` si le texte n'est pas du JSON.
 */
export function parseWebhookJson(rawBody: string): unknown {
  const quoted = rawBody.replace(ID_NUMBER_RE, (_m, key: string, sep: string, digits: string) => `"${key}"${sep}"${digits}"`);
  try {
    return JSON.parse(quoted) as unknown;
  } catch {
    throw new MetaWebhookPayloadError("Notification Meta : corps JSON illisible.");
  }
}

/** Identifiant Meta : chaîne de chiffres, ou entier sûr (jamais un nombre arrondi). */
function toMetaId(v: string | number, ctx: z.RefinementCtx): string {
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v) || v < 0) {
      ctx.addIssue({ code: "custom", message: "identifiant trop long pour un nombre JSON : précision perdue" });
      return z.NEVER;
    }
    return String(v);
  }
  const s = v.trim();
  if (!/^\d{1,25}$/.test(s)) {
    ctx.addIssue({ code: "custom", message: "identifiant Meta attendu (chiffres)" });
    return z.NEVER;
  }
  return s;
}

const MetaIdSchema = z.union([z.string(), z.number()]).transform(toMetaId);

/** Identifiant facultatif : « 0 » (lead organique ou de test, sans publicité) vaut absence. */
const OptionalMetaIdSchema = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((v, ctx): string | undefined => {
    if (v === null || v === undefined) return undefined;
    const id = toMetaId(v, ctx);
    return typeof id === "string" && /^0+$/.test(id) ? undefined : id;
  });

/** Horodatage : secondes Unix (nombre ou chaîne de chiffres), ou date ISO ; converti en secondes. */
const CreatedTimeSchema = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v): number | undefined => {
    if (v === null || v === undefined) return undefined;
    if (typeof v === "number") return Number.isFinite(v) && v > 0 ? Math.trunc(v) : undefined;
    const s = v.trim();
    if (/^\d{9,11}$/.test(s)) return Number(s);
    const ms = Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    return Number.isNaN(ms) ? undefined : Math.trunc(ms / 1000);
  });

const LeadgenValueSchema = z.object({
  leadgen_id: MetaIdSchema,
  page_id: OptionalMetaIdSchema,
  form_id: OptionalMetaIdSchema,
  ad_id: OptionalMetaIdSchema,
  adgroup_id: OptionalMetaIdSchema,
  created_time: CreatedTimeSchema,
});

const WebhookEnvelopeSchema = z.object({
  object: z.string(),
  entry: z
    .array(
      z.object({
        id: z.unknown().optional(),
        time: z.unknown().optional(),
        changes: z.array(z.object({ field: z.string(), value: z.unknown() })).optional(),
      }),
    )
    .default([]),
});

function describeIssues(error: z.ZodError): string {
  // Uniquement les chemins et messages de validation, jamais les valeurs reçues.
  return error.issues.map((i) => `${i.path.join(".") || "(racine)"} : ${i.message}`).join(" ; ");
}

/**
 * Extrait les créations de leads d'une notification Webhooks déjà analysée
 * (utiliser `parseWebhookJson()` sur le corps brut).
 * - `object` différent de `page` : notification ignorée (liste vide) ;
 * - changements autres que `leadgen` : ignorés ;
 * - un même `leadgen_id` présent deux fois dans le lot n'est renvoyé qu'une fois ;
 * - enveloppe ou changement `leadgen` invalide : `MetaWebhookPayloadError`.
 */
export function parseLeadgenWebhook(body: unknown): LeadgenChange[] {
  const envelope = WebhookEnvelopeSchema.safeParse(body);
  if (!envelope.success) {
    throw new MetaWebhookPayloadError(`Notification Meta invalide : ${describeIssues(envelope.error)}`);
  }
  if (envelope.data.object !== "page") return [];

  const seen = new Set<string>();
  const changes: LeadgenChange[] = [];
  envelope.data.entry.forEach((entry, entryIndex) => {
    (entry.changes ?? []).forEach((change, changeIndex) => {
      if (change.field !== "leadgen") return;
      const value = LeadgenValueSchema.safeParse(change.value);
      if (!value.success) {
        throw new MetaWebhookPayloadError(
          `Changement leadgen invalide (entrée ${entryIndex}, changement ${changeIndex}) : ${describeIssues(value.error)}`,
        );
      }
      const v = value.data;
      if (seen.has(v.leadgen_id)) return;
      seen.add(v.leadgen_id);
      const out: LeadgenChange = { leadgenId: v.leadgen_id };
      if (v.page_id) out.pageId = v.page_id;
      if (v.form_id) out.formId = v.form_id;
      if (v.ad_id) out.adId = v.ad_id;
      if (v.adgroup_id) out.adgroupId = v.adgroup_id;
      if (v.created_time !== undefined) out.createdTime = v.created_time;
      changes.push(out);
    });
  });
  return changes;
}

/** Identifiant d'événement Inngest déterministe : un webhook rejoué est dédoublonné (24 h). */
export function leadgenEventId(leadgenId: string): string {
  return `meta-leadgen-${leadgenId}`;
}
