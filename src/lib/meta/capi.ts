import "server-only";
import { z } from "zod";
import { env } from "@/lib/env";
import { DEFAULT_META_GRAPH_VERSION, GRAPH_HOST, GraphErrorSchema, MetaGraphError, MetaPermissionError, VERSION_RE, classifyGraphError, redact } from "./graph";

/**
 * API Conversions pour le CRM (« Conversion Leads ») : renvoie à Meta les étapes atteintes par
 * chaque lead des formulaires instantanés. Documentation officielle vérifiée le 5 décembre 2026 :
 * - https://developers.facebook.com/docs/marketing-api/conversions-api/conversion-leads-integration/payload-specification :
 *   `event_name` = nom libre de l'étape du CRM (toutes les étapes, y compris la première) ;
 *   `event_time` = secondes Unix (GMT), au plus 7 jours avant l'envoi et après la création du lead ;
 *   `action_source` = "system_generated" ; `custom_data.event_source` = "crm" ;
 *   `custom_data.lead_event_source` = nom de l'outil (ex. « In-house CRM ») ;
 *   `user_data.lead_id` = identifiant Meta du lead (15 à 17 chiffres), invalide => événement rejeté.
 * - https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api :
 *   POST https://graph.facebook.com/v27.0/{PIXEL_ID}/events, `data` = liste d'événements,
 *   `access_token` ; `event_id` évite les doublons ; un événement de plus de 7 jours fait
 *   échouer toute la requête ; `test_event_code` (outil de test des événements) à retirer en
 *   production.
 *
 * Un événement par requête : un rejet (identifiant invalide…) ne bloque pas les autres.
 */

/** Étapes du CRM envoyées, dans l'ordre du parcours. */
export const CRM_STAGES = {
  recu: "Demande reçue",
  qualifie: "Lead qualifié",
  devis_valide: "Devis validé",
  signe: "Devis signé",
} as const;
export type CrmStage = keyof typeof CRM_STAGES;
export const CRM_STAGE_ORDER: readonly CrmStage[] = ["recu", "qualifie", "devis_valide", "signe"];

/** Nom de l'outil d'où viennent les étapes (exemples de Meta : « In-house CRM »). */
export const LEAD_EVENT_SOURCE = "In-house CRM";
/** Âge maximal d'un événement accepté par Meta. */
export const CAPI_MAX_AGE_SECONDS = 7 * 24 * 3600;

const LEAD_ID_RE = /^\d{15,17}$/;
const PIXEL_ID_RE = /^\d{1,25}$/;

export type CrmEvent = {
  /** Identifiant unique de l'envoi (`event_id`) : un renvoi n'est pas compté deux fois. */
  eventId: string;
  stage: CrmStage;
  /** Secondes Unix (GMT). */
  eventTime: number;
  /** Identifiant Meta du lead, en chiffres (jamais converti en nombre JavaScript). */
  metaLeadId: string;
};

export function isValidMetaLeadId(value: string): boolean {
  return LEAD_ID_RE.test(value);
}

/**
 * Corps JSON de l'envoi. `lead_id` est écrit comme un nombre JSON (forme des exemples de Meta)
 * directement à partir de ses chiffres : un identifiant de 17 chiffres dépasse la précision des
 * nombres JavaScript et serait abîmé par `JSON.stringify` d'un `number`.
 */
export function buildCrmEventBody(event: CrmEvent, testEventCode?: string | null): string {
  if (!isValidMetaLeadId(event.metaLeadId)) throw new Error("Identifiant de lead Meta invalide (15 à 17 chiffres).");
  if (!Number.isInteger(event.eventTime) || event.eventTime <= 0) throw new Error("Date d'événement invalide.");
  const placeholder = "__LEAD_ID__";
  const body: Record<string, unknown> = {
    data: [
      {
        event_name: CRM_STAGES[event.stage],
        event_time: event.eventTime,
        action_source: "system_generated",
        event_id: event.eventId,
        custom_data: { event_source: "crm", lead_event_source: LEAD_EVENT_SOURCE },
        user_data: { lead_id: placeholder },
      },
    ],
  };
  if (testEventCode) body.test_event_code = testEventCode;
  return JSON.stringify(body).replace(`"${placeholder}"`, event.metaLeadId);
}

export type CrmSendResult = { ok: true; response: Record<string, unknown> } | { ok: false; rejected: string };

export interface MetaCapiClient {
  sendCrmEvent(pixelId: string, event: CrmEvent): Promise<CrmSendResult>;
}

export type MetaCapiClientOptions = {
  fetch?: typeof fetch;
  version?: string;
  /** Jeton de l'API Conversions (Gestionnaire d'événements) ; défaut : META_CAPI_ACCESS_TOKEN. */
  accessToken?: string;
  /** Code de l'outil de test des événements ; défaut : META_CAPI_TEST_EVENT_CODE. */
  testEventCode?: string | null;
  timeoutMs?: number;
};

export function isMetaCapiConfigured(): boolean {
  return Boolean(env().META_CAPI_ACCESS_TOKEN);
}

const SuccessSchema = z.looseObject({ events_received: z.number().optional(), fbtrace_id: z.string().optional() });

export function createMetaCapiClient(opts: MetaCapiClientOptions = {}): MetaCapiClient {
  const fetchImpl = opts.fetch ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  return {
    async sendCrmEvent(pixelId, event) {
      const noDetails = { httpStatus: null, code: null, subcode: null, fbtraceId: null };
      if (!PIXEL_ID_RE.test(pixelId)) throw new MetaPermissionError("Identifiant du pixel invalide (chiffres).", noDetails);
      const version = opts.version || env().META_GRAPH_VERSION || DEFAULT_META_GRAPH_VERSION;
      if (!VERSION_RE.test(version)) throw new MetaPermissionError(`Version de l'API Graph invalide : « ${version} ».`, noDetails);
      const accessToken = opts.accessToken ?? env().META_CAPI_ACCESS_TOKEN ?? "";
      if (!accessToken) throw new MetaPermissionError("Jeton META_CAPI_ACCESS_TOKEN absent : envoi des étapes à Meta impossible.", noDetails);
      const testCode = opts.testEventCode === undefined ? env().META_CAPI_TEST_EVENT_CODE || null : opts.testEventCode;

      const url = new URL(`${GRAPH_HOST}/${version}/${pixelId}/events`);
      url.searchParams.set("access_token", accessToken);
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: buildCrmEventBody(event, testCode),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new MetaGraphError("API Conversions de Meta injoignable ou trop lente.", noDetails);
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
        // Paramètre invalide (lead inconnu, date hors délai…) : cet événement seulement est rejeté.
        if (err?.code === 100 && response.status === 400) {
          return { ok: false, rejected: redact(err.message ?? "Événement rejeté par Meta.", [accessToken]) };
        }
        throw classifyGraphError(
          response.status,
          err,
          [accessToken],
          "Envoi des étapes du CRM refusé par Meta",
          "Vérifier le jeton de l'API Conversions (Gestionnaire d'événements) et l'identifiant du pixel (Réglages > Publicité).",
        );
      }
      const ok = SuccessSchema.safeParse(json);
      return { ok: true, response: ok.success ? { events_received: ok.data.events_received ?? null, fbtrace_id: ok.data.fbtrace_id ?? null } : {} };
    },
  };
}

/** Faux client pour les tests. */
export function createFakeMetaCapiClient(behaviour: (event: CrmEvent) => CrmSendResult | Error = () => ({ ok: true, response: { events_received: 1 } })) {
  const sent: Array<{ pixelId: string; event: CrmEvent }> = [];
  const client: MetaCapiClient = {
    async sendCrmEvent(pixelId, event) {
      const r = behaviour(event);
      if (r instanceof Error) throw r;
      sent.push({ pixelId, event });
      return r;
    },
  };
  return { client, sent };
}
