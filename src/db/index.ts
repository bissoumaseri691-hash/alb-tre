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
 *
 * Vercel met l'instance en veille entre deux requêtes : une connexion restée ouverte peut être
 * coupée en silence pendant la veille, et la requête suivante attendait alors jusqu'à l'expiration
 * de la fonction (300 s, page qui ne se charge pas ; constaté le 6 décembre 2026). D'où :
 * - `idle_timeout` court : au réveil, le minuteur expiré ferme la connexion inactive avant
 *   qu'elle ne serve ; la requête en ouvre une neuve (le pooler est fait pour ça) ;
 * - `max_lifetime` : aucune connexion ne vit plus de 10 minutes ;
 * - `connect_timeout` : une ouverture qui n'aboutit pas échoue en 10 s au lieu de bloquer.
 */
export function getDb(): Db {
  if (!globalThis.__albatreDb) {
    const client = postgres(requireEnv("DATABASE_URL"), {
      prepare: false,
      max: env().DATABASE_POOL_MAX ?? 5,
      fetch_types: env().DATABASE_FETCH_TYPES !== "0",
      idle_timeout: 5,
      max_lifetime: 60 * 10,
      connect_timeout: 10,
    });
    globalThis.__albatreDb = drizzle(client, { schema: fullSchema }) as unknown as Db;
  }
  return globalThis.__albatreDb;
}

export type { Db, DbOrTx } from "./types";
