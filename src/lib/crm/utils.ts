import { sql } from "drizzle-orm";
import type { z } from "zod";
import type { Db, DbOrTx } from "@/db/types";
import { CrmValidationError } from "./errors";

/**
 * Exécute `fn` dans une transaction : nouvelle transaction sur une base, point de sauvegarde
 * (savepoint) si l'on est déjà dans une transaction.
 */
export function withTransaction<T>(db: DbOrTx, fn: (tx: DbOrTx) => Promise<T>): Promise<T> {
  // Les deux membres de l'union exposent `transaction` avec le même rappel ; TypeScript ne sait pas
  // résoudre l'appel sur une union de signatures génériques, d'où la conversion vers `Db`
  // (PgTransaction hérite de PgDatabase : l'appel reste celui de l'objet réel, savepoint compris).
  return (db as Db).transaction((tx) => fn(tx));
}

/**
 * Verrous consultatifs de transaction (libérés au COMMIT/ROLLBACK), pris dans un ordre stable
 * pour éviter tout interblocage. Sert à sérialiser deux arrivées simultanées d'un même client.
 */
export async function lockKeys(db: DbOrTx, keys: Array<string | null | undefined>): Promise<void> {
  const unique = [...new Set(keys.filter((k): k is string => Boolean(k)))].sort();
  for (const key of unique) {
    await db.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
  }
}

/** Format d'un identifiant uuid Postgres (évite une erreur SQL sur un identifiant mal formé). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Texte nettoyé : espaces superflus retirés, chaîne vide → null, longueur bornée. */
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/** Code postal : « 77 000 » → « 77000 » ; autre format conservé tel quel (nettoyé). */
export function cleanPostcodeText(value: unknown): string | null {
  const text = cleanText(value, 20);
  if (!text) return null;
  const compact = text.replace(/\s+/g, "");
  return /^\d{5}$/.test(compact) ? compact : text;
}

/** Lieu tel que saisi (adresse, code postal, ville), avant géocodage. */
export type RawLocation = { addressRaw: string | null; postcode: string | null; city: string | null };

/**
 * Nettoie un lieu saisi par le client ou par une personne : mêmes règles pour la fiche contact
 * et pour la demande (espaces superflus retirés, vide → null, longueurs bornées).
 */
export function cleanRawLocation(input: { address?: unknown; postcode?: unknown; city?: unknown }): RawLocation {
  return {
    addressRaw: cleanText(input.address, 500),
    postcode: cleanPostcodeText(input.postcode),
    city: cleanText(input.city, 100),
  };
}

/** Arrondi au centième (colonnes numeric(…, 2)). */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Date AAAA-MM-JJ réellement existante (refuse 2026-02-30). */
export function isRealIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Sérialisation JSON à clés triées : comparaison fiable de valeurs jsonb (Postgres réordonne les clés). */
export function stableStringify(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

/** Code d'erreur Postgres « unique_violation ». */
const PG_UNIQUE_VIOLATION = "23505";

/**
 * Vrai si l'erreur est une violation d'unicité Postgres (code 23505). Drizzle enveloppe l'erreur
 * du pilote (postgres-js, PGlite) dans `cause` : on remonte la chaîne des causes.
 * `constraint` restreint à une contrainte précise quand le pilote donne son nom.
 */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current !== null && typeof current === "object"; depth++) {
    const e = current as { code?: unknown; constraint_name?: unknown; constraint?: unknown; cause?: unknown };
    if (e.code === PG_UNIQUE_VIOLATION) {
      if (!constraint) return true;
      // postgres-js : `constraint_name` ; PGlite (pg-protocol) : `constraint`.
      const name = typeof e.constraint_name === "string" ? e.constraint_name : e.constraint;
      return typeof name !== "string" || name === constraint;
    }
    current = e.cause;
  }
  return false;
}

/** Valide avec Zod et lève une erreur lisible (chemins seulement, jamais les valeurs : données personnelles). */
export function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(racine)"} : ${i.message}`);
    throw new CrmValidationError(`${what} invalide : ${issues.join(" ; ")}`, issues);
  }
  return parsed.data;
}
