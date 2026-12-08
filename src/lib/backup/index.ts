/**
 * Sauvegarde logique de la base et test de restauration (SPEC « Fiabilité » : sauvegarde
 * quotidienne de la base et test de restauration chaque trimestre ; `docs/deploiement.md` §6-7).
 *
 * Complète les sauvegardes de Supabase (plan Pro) ou les remplace (plan gratuit, non sauvegardé) :
 * - `dumpDatabase` : les 16 tables lues dans UNE transaction en lecture seule (image cohérente) ;
 * - `encryptBackup` / `decryptBackup` : JSON compressé puis chiffré (AES-256-GCM, clé tirée de la
 *   phrase `BACKUP_PASSPHRASE` par scrypt) — jamais d'export en clair sur un disque ;
 * - `restoreDatabase` : réinsertion dans une base VIDE au schéma à jour, dans l'ordre des clés
 *   étrangères, en une transaction ;
 * - `fingerprint` : nombre de lignes et empreinte SHA-256 de chaque table, pour prouver que la
 *   base restaurée est identique à l'originale.
 *
 * Ne contient pas les photos (Storage) : elles se sauvegardent à part.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { count, getTableColumns, getTableName } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import {
  adSnapshots,
  agentRuns,
  appointments,
  approvals,
  capiEvents,
  commissions,
  contacts,
  jobs,
  leadEvents,
  leads,
  messages,
  optOuts,
  priceRules,
  quotes,
  serviceAreas,
  settings,
  templates,
  users,
} from "@/db/schema";
import type { Db } from "@/db/types";

/** Ordre d'insertion compatible avec les clés étrangères (une table après celles qu'elle cite). */
export const BACKUP_TABLES: readonly PgTable[] = [
  users,
  settings,
  templates,
  priceRules,
  serviceAreas,
  contacts,
  leads,
  leadEvents,
  quotes,
  jobs,
  commissions,
  appointments,
  approvals,
  messages,
  adSnapshots,
  capiEvents,
  optOuts,
  agentRuns,
];

export const BACKUP_FORMAT = "albatre-sauvegarde";
export const BACKUP_VERSION = 1;

export type BackupData = {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  createdAt: string;
  /** Lignes par nom de table SQL (propriétés au nom du schéma Drizzle). */
  tables: Record<string, Record<string, unknown>[]>;
};

export type TableFingerprint = { rows: number; sha256: string };

/** Toutes les tables, lues dans une transaction en lecture seule (image cohérente). */
export async function dumpDatabase(db: Db, now: Date = new Date()): Promise<BackupData> {
  const tables: BackupData["tables"] = {};
  await db.transaction(
    async (tx) => {
      for (const table of BACKUP_TABLES) {
        tables[getTableName(table)] = (await tx.select().from(table)) as Record<string, unknown>[];
      }
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt: now.toISOString(), tables };
}

/** JSON canonique : clés triées à tous les niveaux, dates en ISO 8601. */
function canonical(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Empreinte de chaque table : indépendante de l'ordre des lignes. */
export function fingerprint(data: Pick<BackupData, "tables">): Record<string, TableFingerprint> {
  const out: Record<string, TableFingerprint> = {};
  for (const table of BACKUP_TABLES) {
    const name = getTableName(table);
    const rows = (data.tables[name] ?? []).map(canonical).sort();
    out[name] = { rows: rows.length, sha256: createHash("sha256").update(rows.join("\n")).digest("hex") };
  }
  return out;
}

/** Tables dont l'empreinte diffère (vide = identiques). */
export function compareFingerprints(a: Record<string, TableFingerprint>, b: Record<string, TableFingerprint>): string[] {
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...names].filter((n) => a[n]?.rows !== b[n]?.rows || a[n]?.sha256 !== b[n]?.sha256).sort();
}

/** Colonnes horodatées d'une table (relues en `Date` après le passage par JSON). */
function timestampKeys(table: PgTable): string[] {
  return Object.entries(getTableColumns(table))
    .filter(([, column]) => column.columnType === "PgTimestamp")
    .map(([key]) => key);
}

function revive(row: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out = { ...row };
  for (const key of keys) {
    const v = out[key];
    if (typeof v === "string") out[key] = new Date(v);
  }
  return out;
}

export class BackupError extends Error {}

const INSERT_CHUNK = 200;

/**
 * Réinsère une sauvegarde dans une base VIDE dont le schéma est à jour (migrations appliquées).
 * Refuse une base qui contient déjà des données : une restauration n'écrase jamais rien.
 */
export async function restoreDatabase(db: Db, data: BackupData): Promise<void> {
  if (data.format !== BACKUP_FORMAT || data.version !== BACKUP_VERSION) throw new BackupError("Format de sauvegarde inconnu.");
  await db.transaction(async (tx) => {
    for (const table of BACKUP_TABLES) {
      const [{ n }] = await tx.select({ n: count() }).from(table);
      if (n > 0) throw new BackupError(`La base cible n'est pas vide (table ${getTableName(table)}) : restauration refusée.`);
    }
    for (const table of BACKUP_TABLES) {
      const keys = timestampKeys(table);
      const rows = (data.tables[getTableName(table)] ?? []).map((r) => revive(r, keys));
      for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
        await tx.insert(table).values(rows.slice(i, i + INSERT_CHUNK));
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Chiffrement (AES-256-GCM, clé scrypt)
// ---------------------------------------------------------------------------

const MAGIC = Buffer.from("ALBSAV1\n", "utf8");
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
export const MIN_PASSPHRASE_LENGTH = 16;

function keyFrom(passphrase: string, salt: Buffer): Buffer {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new BackupError(`Phrase de chiffrement trop courte (${MIN_PASSPHRASE_LENGTH} caractères au moins).`);
  }
  return scryptSync(passphrase, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

export function encryptBackup(data: BackupData, passphrase: string): Buffer {
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(passphrase, salt), iv);
  const body = Buffer.concat([cipher.update(gzipSync(Buffer.from(JSON.stringify(data), "utf8"))), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}

export function decryptBackup(file: Buffer, passphrase: string): BackupData {
  if (file.length < MAGIC.length + SALT_BYTES + IV_BYTES + TAG_BYTES || !file.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new BackupError("Ce fichier n'est pas une sauvegarde Albâtre.");
  }
  let offset = MAGIC.length;
  const salt = file.subarray(offset, (offset += SALT_BYTES));
  const iv = file.subarray(offset, (offset += IV_BYTES));
  const tag = file.subarray(offset, (offset += TAG_BYTES));
  const decipher = createDecipheriv("aes-256-gcm", keyFrom(passphrase, salt), iv);
  decipher.setAuthTag(tag);
  let plain: Buffer;
  try {
    plain = Buffer.concat([decipher.update(file.subarray(offset)), decipher.final()]);
  } catch {
    throw new BackupError("Déchiffrement impossible : phrase incorrecte ou fichier abîmé.");
  }
  const data = JSON.parse(gunzipSync(plain).toString("utf8")) as BackupData;
  if (data.format !== BACKUP_FORMAT || data.version !== BACKUP_VERSION) throw new BackupError("Format de sauvegarde inconnu.");
  return data;
}

/** Après un passage par JSON (fichier), les dates sont des chaînes : relues comme à l'origine. */
export function reviveBackup(data: BackupData): BackupData {
  const tables: BackupData["tables"] = {};
  for (const table of BACKUP_TABLES) {
    const name = getTableName(table);
    const keys = timestampKeys(table);
    tables[name] = (data.tables[name] ?? []).map((r) => revive(r, keys));
  }
  return { ...data, tables };
}
