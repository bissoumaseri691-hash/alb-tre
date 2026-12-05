import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Vérification de la signature des notifications Webhooks de Meta.
 *
 * Documentation vérifiée (novembre 2026) :
 * https://developers.facebook.com/docs/graph-api/webhooks/getting-started
 * — Meta signe chaque notification avec HMAC-SHA256 du corps BRUT (tel que reçu) et la clé
 *   secrète de l'application (App Secret), et place la signature dans l'en-tête
 *   `X-Hub-Signature-256` sous la forme `sha256=<64 caractères hexadécimaux>`.
 *
 * Le corps doit être celui reçu, octet pour octet (ne jamais re-sérialiser un JSON parsé :
 * Meta échappe l'unicode, une re-sérialisation casserait la signature).
 */

const SIGNATURE_HEADER_RE = /^sha256=([0-9a-fA-F]{64})$/;

/** Nom de l'en-tête de signature (comparaison insensible à la casse côté HTTP). */
export const META_SIGNATURE_HEADER = "x-hub-signature-256";

/**
 * Vrai seulement si l'en-tête `X-Hub-Signature-256` correspond au HMAC-SHA256 du corps brut.
 * Rejette tout en-tête absent ou mal formé, et tout secret vide. Comparaison à temps constant
 * (`timingSafeEqual` sur deux tampons de 32 octets).
 */
export function verifyMetaSignature(rawBody: string, signatureHeader: string | null, appSecret: string): boolean {
  if (!appSecret || typeof rawBody !== "string" || !signatureHeader) return false;
  const match = SIGNATURE_HEADER_RE.exec(signatureHeader.trim());
  if (!match) return false;

  const received = Buffer.from(match[1], "hex");
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  // Longueurs toujours égales ici (32 octets), mais on vérifie : timingSafeEqual lève sinon.
  if (received.length !== expected.length) return false;
  return timingSafeEqual(received, expected);
}

/** Calcule l'en-tête attendu (utile aux tests et à l'outil de rejeu local). */
export function computeMetaSignatureHeader(rawBody: string, appSecret: string): string {
  return `sha256=${createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex")}`;
}

/**
 * Comparaison à temps constant de deux chaînes de longueurs quelconques (jeton de vérification
 * du webhook). On compare les empreintes SHA-256 : même longueur, et aucune fuite de la
 * longueur du secret.
 */
export function timingSafeEqualStrings(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest();
  const hb = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}

/**
 * `appsecret_proof` de l'API Graph : HMAC-SHA256 du jeton d'accès avec l'App Secret, en hexadécimal.
 * https://developers.facebook.com/docs/graph-api/securing-requests
 */
export function computeAppSecretProof(accessToken: string, appSecret: string): string {
  return createHmac("sha256", appSecret).update(accessToken, "utf8").digest("hex");
}
