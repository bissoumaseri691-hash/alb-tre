import { META_SIGNATURE_HEADER, timingSafeEqualStrings, verifyMetaSignature } from "./signature";
import { MetaWebhookPayloadError, parseLeadgenWebhook, parseWebhookJson, type LeadgenChange } from "./webhook";

/**
 * Logique HTTP du webhook Meta, indépendante de Next.js et d'Inngest (dépendances injectées) :
 * la route `src/app/api/webhooks/meta/route.ts` ne fait que brancher l'environnement et Inngest.
 *
 * Règles :
 * - le corps n'est JAMAIS journalisé (données personnelles) ; seuls des compteurs et des motifs
 *   techniques le sont ;
 * - réponse 200 rapide dès que les événements sont confiés à Inngest (le lead est récupéré
 *   ensuite, de façon asynchrone et rejouable) ;
 * - échec de l'envoi à Inngest => 500 : Meta rejoue la notification (jusqu'à 36 h) ; les
 *   identifiants d'événements déterministes et la contrainte unique (source, source_ref) en base
 *   empêchent tout doublon.
 */

export type WebhookLogger = {
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
};

/** Taille maximale acceptée (Meta regroupe au plus 1000 mises à jour par notification). */
export const MAX_WEBHOOK_BODY_BYTES = 2_000_000;

const CHALLENGE_RE = /^[A-Za-z0-9._-]{1,512}$/;

function text(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

/**
 * Poignée de main d'abonnement (GET) : `hub.mode=subscribe`, `hub.verify_token` égal au jeton
 * configuré (comparaison à temps constant) => renvoie `hub.challenge` en texte brut (200) ; sinon 403.
 */
export function handleMetaVerification(url: URL, verifyToken: string | undefined | null, logger: WebhookLogger = console): Response {
  if (!verifyToken) {
    logger.error("[webhook meta] META_WEBHOOK_VERIFY_TOKEN non configuré : vérification refusée.");
    return text("Forbidden", 403);
  }
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  if (mode !== "subscribe" || token === null || challenge === null || !CHALLENGE_RE.test(challenge)) {
    return text("Forbidden", 403);
  }
  if (!timingSafeEqualStrings(token, verifyToken)) {
    logger.warn("[webhook meta] jeton de vérification incorrect.");
    return text("Forbidden", 403);
  }
  return text(challenge, 200);
}

export type MetaNotificationDeps = {
  /** App Secret de l'application Meta (META_APP_SECRET). */
  appSecret: string | undefined | null;
  /** Confie les créations de leads à Inngest (identifiant d'événement déterministe). */
  publish: (changes: LeadgenChange[]) => Promise<void>;
  logger?: WebhookLogger;
};

/**
 * Notification (POST) : lecture du corps brut, vérification de `X-Hub-Signature-256`
 * (401 si invalide), analyse, publication des créations de leads, puis 200.
 */
export async function handleMetaNotification(request: Request, deps: MetaNotificationDeps): Promise<Response> {
  const logger = deps.logger ?? console;
  if (!deps.appSecret) {
    // Configuration manquante : 500 pour que Meta rejoue une fois le secret renseigné.
    logger.error("[webhook meta] META_APP_SECRET non configuré : notification non traitée.");
    return text("Webhook non configuré", 500);
  }

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_WEBHOOK_BODY_BYTES) {
    logger.warn("[webhook meta] corps trop volumineux refusé.", { bytes: declaredLength });
    return text("Payload Too Large", 413);
  }

  const rawBody = await request.text();
  if (rawBody.length > MAX_WEBHOOK_BODY_BYTES) {
    logger.warn("[webhook meta] corps trop volumineux refusé.", { bytes: rawBody.length });
    return text("Payload Too Large", 413);
  }

  if (!verifyMetaSignature(rawBody, request.headers.get(META_SIGNATURE_HEADER), deps.appSecret)) {
    logger.warn("[webhook meta] signature X-Hub-Signature-256 absente ou invalide : notification rejetée.", {
      signaturePresent: request.headers.has(META_SIGNATURE_HEADER),
      bytes: rawBody.length,
    });
    return text("Invalid signature", 401);
  }

  let changes: LeadgenChange[];
  try {
    changes = parseLeadgenWebhook(parseWebhookJson(rawBody));
  } catch (error) {
    if (error instanceof MetaWebhookPayloadError) {
      // Le message ne contient que des chemins de validation, jamais de valeurs.
      logger.error("[webhook meta] notification signée mais illisible.", { reason: error.message });
      return text("Bad Request", 400);
    }
    throw error;
  }

  if (changes.length === 0) return text("EVENT_RECEIVED", 200);

  try {
    await deps.publish(changes);
  } catch (error) {
    logger.error("[webhook meta] échec de l'envoi des événements à Inngest : Meta rejouera la notification.", {
      changes: changes.length,
      // Les événements ne portent que des identifiants Meta (aucune donnée personnelle).
      error: error instanceof Error ? `${error.name}: ${error.message.slice(0, 200)}` : "inconnue",
    });
    return text("Temporary failure", 500);
  }
  return text("EVENT_RECEIVED", 200);
}
