import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env, requireEnv } from "@/lib/env";
import { fullSchema } from "./full-schema";
import type { Db } from "./types";

declare global {
  // Conserve une seule connexion entre les rechargements à chaud en développement.
  var __albatreDb: Db | undefined;
}

/**
 * Connexion à la base (Supabase Postgres, région UE).
 * Le pooler Supabase en mode transaction n'accepte pas les requêtes préparées : prepare: false.
 */
export function getDb(): Db {
  if (!globalThis.__albatreDb) {
    const client = postgres(requireEnv("DATABASE_URL"), {
      prepare: false,
      max: env().DATABASE_POOL_MAX ?? 5,
      fetch_types: env().DATABASE_FETCH_TYPES !== "0",
    });
    globalThis.__albatreDb = drizzle(client, { schema: fullSchema }) as unknown as Db;
  }
  return globalThis.__albatreDb;
}

export type { Db, DbOrTx } from "./types";
