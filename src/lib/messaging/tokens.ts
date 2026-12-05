import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { requireEnv } from "@/lib/env";

/**
 * Jetons signés compacts (liens de désinscription, lien du mini-formulaire de complément).
 *
 * Format : `<charge utile JSON en base64url>.<expiration en secondes, base 36>.<HMAC-SHA256 base64url>`
 * La signature couvre la version du format, la charge utile et l'expiration ; la comparaison
 * se fait à temps constant. Le jeton est SIGNÉ, pas chiffré : la charge utile est lisible par
 * qui détient le lien (n'y mettre que le nécessaire). Secret : TOKEN_SIGNING_SECRET (>= 32 caractères).
 *
 * Chaque usage met une clé `p` (but) dans la charge utile, vérifiée par l'appelant, pour qu'un
 * jeton émis pour un usage ne soit pas accepté pour un autre.
 */

const FORMAT_VERSION = "v1";
/** Au-delà, on refuse sans calcul (liens tronqués ou forgés). */
export const MAX_TOKEN_LENGTH = 2048;

const B64URL_RE = /^[A-Za-z0-9_-]+$/;
const EXP_RE = /^[0-9a-z]{1,11}$/;

export const TokenPayloadSchema = z.record(
  z.string().min(1).max(32),
  z.union([z.string().max(512), z.number()]),
);
export type TokenPayload = z.infer<typeof TokenPayloadSchema>;

function sign(data: string): string {
  return createHmac("sha256", requireEnv("TOKEN_SIGNING_SECRET")).update(data).digest("base64url");
}

function signedPart(body: string, expPart: string): string {
  return `${FORMAT_VERSION}.${body}.${expPart}`;
}

export function createSignedToken(
  payload: Record<string, string | number>,
  ttlSeconds: number,
  now: Date = new Date(),
): string {
  const parsed = TokenPayloadSchema.parse(payload);
  if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
    throw new Error("Durée de validité du jeton invalide (entier de secondes > 0 attendu).");
  }
  const exp = Math.floor(now.getTime() / 1000) + ttlSeconds;
  const body = Buffer.from(JSON.stringify(parsed), "utf8").toString("base64url");
  const expPart = exp.toString(36);
  return `${body}.${expPart}.${sign(signedPart(body, expPart))}`;
}

/** Charge utile si le jeton est intact et non expiré, sinon null (jamais d'exception). */
export function verifySignedToken(token: string, now: Date = new Date()): Record<string, string | number> | null {
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_LENGTH) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [body, expPart, signature] = parts;
  if (!B64URL_RE.test(body) || !EXP_RE.test(expPart) || !B64URL_RE.test(signature)) return null;

  // Comparaison à temps constant de la forme canonique de la signature.
  const expected = Buffer.from(sign(signedPart(body, expPart)), "utf8");
  const given = Buffer.from(signature, "utf8");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  const exp = Number.parseInt(expPart, 36);
  if (!Number.isSafeInteger(exp) || exp * 1000 <= now.getTime()) return null;

  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const parsed = TokenPayloadSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}
