/**
 * lib/meta — entrée Meta Lead Ads (agent 1).
 *
 * Chaîne : webhook `leadgen` de la Page (signature `X-Hub-Signature-256` vérifiée) -> événement
 * Inngest `collecte/meta.leadgen` (id déterministe `meta-leadgen-<leadgen_id>`) -> fonction
 * Inngest qui lit le lead via l'API Graph (`createMetaGraphClient().fetchLead`) -> conversion
 * en `IncomingLead` (`mapMetaLeadToIncoming`) -> `ingestIncomingLead` (lib/crm).
 *
 * Configuration Meta attendue (vérifiée dans la documentation officielle en novembre 2026) :
 * - application Meta avec le produit Webhooks, objet « Page », champ `leadgen` ; application
 *   installée sur la Page (POST /{page-id}/subscribed_apps?subscribed_fields=leadgen) ;
 * - jeton d'accès de Page longue durée (META_PAGE_ACCESS_TOKEN) émis par une personne pouvant
 *   faire de la publicité sur la Page ; permissions : leads_retrieval, pages_show_list,
 *   pages_read_engagement, pages_manage_metadata (abonnement webhook), pages_manage_ads, et
 *   ads_management pour les identifiants de campagne / ensemble / publicité ;
 * - l'application doit avoir accès aux leads dans le gestionnaire d'accès aux leads de la Page
 *   (sinon erreur d'accès => `MetaPermissionError`, traitement humain).
 * - API Graph v27.0 par défaut (META_GRAPH_VERSION pour changer).
 */
export {
  verifyMetaSignature,
  computeMetaSignatureHeader,
  computeAppSecretProof,
  timingSafeEqualStrings,
  META_SIGNATURE_HEADER,
} from "./signature";
export {
  parseLeadgenWebhook,
  parseWebhookJson,
  leadgenEventId,
  MetaWebhookPayloadError,
  type LeadgenChange,
} from "./webhook";
export {
  createMetaGraphClient,
  createFakeMetaGraphClient,
  parseMetaLead,
  MetaPermissionError,
  MetaGraphError,
  DEFAULT_META_GRAPH_VERSION,
  META_LEAD_FIELDS,
  type MetaLead,
  type MetaGraphClient,
  type MetaGraphClientOptions,
} from "./graph";
export {
  mapMetaLeadToIncoming,
  parseSurfaceM2,
  matchServiceKey,
  parseClientType,
  contactTypeFromPropertyType,
  parseDesiredDate,
  parseRooms,
  parseQuantity,
  parseFloor,
  parseYesNo,
  parseSoilingLevel,
  parseMetaCreatedTime,
  normalizeKey,
  resolveMetaTarget,
  META_TARGET_FIELDS,
  type MetaTargetField,
  type MapMetaLeadOptions,
} from "./mapping";
export {
  handleMetaVerification,
  handleMetaNotification,
  MAX_WEBHOOK_BODY_BYTES,
  type MetaNotificationDeps,
  type WebhookLogger,
} from "./webhook-handler";
