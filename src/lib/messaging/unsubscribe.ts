import type { DbOrTx } from "@/db/types";
import type { OptOutKind } from "@/lib/domain";
import { addOptOut, normalizeOptOutValue } from "./opt-out";
import { maskEmail, maskPhone } from "./sanitize";
import { createSignedToken, verifySignedToken } from "./tokens";

/**
 * Liens de désinscription : `{APP_URL}/desinscription?t=<jeton signé>`.
 * Le jeton porte le but (`p`), le type (`k` : email ou phone) et la valeur normalisée (`v`) :
 * l'opposition est enregistrée même si le contact a été supprimé entre-temps.
 * Le lien n'est envoyé qu'à la personne concernée (sa propre adresse ou son propre numéro).
 */

export const UNSUBSCRIBE_PURPOSE = "desinscription";
/** Un lien de désinscription doit rester valable longtemps (un email peut être relu des mois après). */
export const UNSUBSCRIBE_TOKEN_TTL_SECONDS = 400 * 24 * 3600;
export const UNSUBSCRIBE_PATH = "/desinscription";
/** Point d'entrée « désinscription en un clic » (RFC 8058, en-tête List-Unsubscribe-Post). */
export const ONE_CLICK_UNSUBSCRIBE_PATH = "/desinscription/un-clic";

export type UnsubscribeTarget = { kind: OptOutKind; value: string };

export function createUnsubscribeToken(target: UnsubscribeTarget, now: Date = new Date()): string {
  const normalized = normalizeOptOutValue(target.kind, target.value);
  if (!normalized) throw new Error("Valeur de désinscription invalide.");
  return createSignedToken(
    { p: UNSUBSCRIBE_PURPOSE, k: target.kind, v: normalized },
    UNSUBSCRIBE_TOKEN_TTL_SECONDS,
    now,
  );
}

function trimSlash(appUrl: string): string {
  return appUrl.replace(/\/+$/, "");
}

export function buildUnsubscribeUrl(appUrl: string, token: string): string {
  return `${trimSlash(appUrl)}${UNSUBSCRIBE_PATH}?t=${encodeURIComponent(token)}`;
}

export function buildOneClickUnsubscribeUrl(appUrl: string, token: string): string {
  return `${trimSlash(appUrl)}${ONE_CLICK_UNSUBSCRIBE_PATH}?t=${encodeURIComponent(token)}`;
}

/** Cible d'un jeton de désinscription valide, sinon null (jeton altéré, expiré ou d'un autre usage). */
export function readUnsubscribeToken(token: string | null | undefined, now: Date = new Date()): UnsubscribeTarget | null {
  if (!token) return null;
  const payload = verifySignedToken(token, now);
  if (!payload || payload.p !== UNSUBSCRIBE_PURPOSE) return null;
  const kind = payload.k;
  if (kind !== "email" && kind !== "phone") return null;
  const value = typeof payload.v === "string" ? normalizeOptOutValue(kind, payload.v) : null;
  return value ? { kind, value } : null;
}

export function maskUnsubscribeTarget(target: UnsubscribeTarget): string {
  return target.kind === "email" ? maskEmail(target.value) : maskPhone(target.value);
}

export type UnsubscribeResult =
  | { ok: true; kind: OptOutKind; masked: string }
  | { ok: false; reason: "jeton_invalide" };

/** Enregistre l'opposition demandée par un lien de désinscription (idempotent). */
export async function processUnsubscribe(
  db: DbOrTx,
  token: string | null | undefined,
  opts: { now?: Date; source?: string } = {},
): Promise<UnsubscribeResult> {
  const target = readUnsubscribeToken(token, opts.now ?? new Date());
  if (!target) return { ok: false, reason: "jeton_invalide" };
  await addOptOut(db, { kind: target.kind, value: target.value, source: opts.source ?? "lien_desinscription" });
  return { ok: true, kind: target.kind, masked: maskUnsubscribeTarget(target) };
}
