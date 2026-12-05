import { inngest, metaLeadgenReceived } from "@/inngest/client";
import { env } from "@/lib/env";
import {
  handleMetaNotification,
  handleMetaVerification,
  leadgenEventId,
  type LeadgenChange,
  type WebhookLogger,
} from "@/lib/meta";
import { captureError } from "@/lib/observability";

/**
 * Webhook Meta Lead Ads (champ `leadgen` de la Page).
 * - GET : poignée de main d'abonnement (hub.mode / hub.verify_token / hub.challenge).
 * - POST : notification signée (X-Hub-Signature-256) -> événements Inngest dédoublonnés.
 * Route publique : l'authenticité repose sur la signature HMAC, pas sur une session.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Journal du webhook : les erreurs (configuration, Inngest, notification illisible) remontent à
 * Sentry via `captureError` (masqué) ; une signature invalide reste un simple avertissement
 * (n'importe qui peut appeler cette URL publique). Jamais le corps de la requête.
 */
const logger: WebhookLogger = {
  warn: (message, meta) => console.warn(message, meta ?? {}),
  error: (message, meta) => captureError(new Error(message), { source: "webhook_meta", ...meta }),
};

/** Inngest : on regroupe les envois par paquets (une notification Meta peut en compter 1000). */
const SEND_CHUNK_SIZE = 100;

async function publishLeadgenChanges(changes: LeadgenChange[]): Promise<void> {
  for (let i = 0; i < changes.length; i += SEND_CHUNK_SIZE) {
    const chunk = changes.slice(i, i + SEND_CHUNK_SIZE);
    await inngest.send(
      chunk.map((change) => metaLeadgenReceived.create(change, { id: leadgenEventId(change.leadgenId) })),
    );
  }
}

export async function GET(request: Request): Promise<Response> {
  return handleMetaVerification(new URL(request.url), env().META_WEBHOOK_VERIFY_TOKEN, logger);
}

export async function POST(request: Request): Promise<Response> {
  return handleMetaNotification(request, {
    appSecret: env().META_APP_SECRET,
    publish: publishLeadgenChanges,
    logger,
  });
}
