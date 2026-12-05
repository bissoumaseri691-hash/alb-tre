import "server-only";
import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { createRateLimiter } from "./rate-limit";

/**
 * Limiteurs partagés par les Server Actions d'authentification (une instance par
 * processus serveur). Les clés de compte sont hachées : aucun email en mémoire en clair.
 */
const FIFTEEN_MINUTES = 15 * 60 * 1000;

const loginLimiter = createRateLimiter({ limit: 10, windowMs: FIFTEEN_MINUTES });
const loginIpLimiter = createRateLimiter({ limit: 30, windowMs: FIFTEEN_MINUTES });
const mfaLimiter = createRateLimiter({ limit: 10, windowMs: 5 * 60 * 1000 });
const resetLimiter = createRateLimiter({ limit: 5, windowMs: FIFTEEN_MINUTES });

function hashKey(value: string): string {
  return createHash("sha256").update(value.trim().toLowerCase()).digest("base64url").slice(0, 22);
}

/** IP du visiteur (premier élément de X-Forwarded-For, posé par l'hébergeur). */
export async function clientIp(): Promise<string> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || h.get("x-real-ip")?.trim() || "inconnue";
}

/** Tentative de connexion : 10 par compte et 30 par IP sur 15 minutes. */
export async function loginThrottle(email: unknown): Promise<() => boolean> {
  const ip = await clientIp();
  const account = typeof email === "string" ? hashKey(email) : "invalide";
  return () => loginIpLimiter.consume([`ip:${ip}`]) && loginLimiter.consume([`compte:${account}`]);
}

/** Saisie d'un code TOTP : 10 essais par utilisateur et par IP sur 5 minutes. */
export async function mfaThrottle(userId: string): Promise<() => boolean> {
  const ip = await clientIp();
  return () => mfaLimiter.consume([`ip:${ip}`, `utilisateur:${userId}`]);
}

/** Demande de réinitialisation : 5 par IP sur 15 minutes. */
export async function resetThrottle(): Promise<() => boolean> {
  const ip = await clientIp();
  return () => resetLimiter.consume([`ip:${ip}`]);
}
