import "server-only";
import { attachDatabasePool } from "@vercel/functions";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env, requireEnv } from "@/lib/env";
import { captureError } from "@/lib/observability";
import { fullSchema } from "./full-schema";
import type { Db } from "./types";

declare global {
  // Conserve une seule connexion entre les rechargements à chaud en développement.
  var __albatreDb: Db | undefined;
}

/**
 * Connexion à la base (Supabase Postgres, région UE), par le pooler Supabase en mode transaction.
 *
 * Pilote `pg` (node-postgres) avec `attachDatabasePool` de Vercel, comme le recommandent Vercel
 * (« Connection pooling with functions », mis à jour le 23 juillet 2026) et Supabase (« hanging
 * queries in Vercel serverless functions », 4 novembre 2026). Raison, constatée le 6 décembre 2026
 * avec `postgres` (postgres.js) : Vercel met l'instance en veille entre deux requêtes ; pendant la
 * veille les minuteurs ne tournent pas, le pooler coupe la connexion inactive, et au réveil la
 * requête partait sur une connexion morte → page bloquée jusqu'à l'expiration (300 s), lectures
 * annulées par le délai de Postgres, automatismes en échec.
 *
 * - `attachDatabasePool` : après chaque requête, Vercel garde l'instance éveillée le temps que
 *   `idleTimeoutMillis` ferme les connexions inactives, AVANT la mise en veille ;
 * - `connectionTimeoutMillis` : ouvrir une connexion ou en attendre une libre échoue en 10 s ;
 * - `query_timeout` : délai côté client ; une requête sans réponse échoue en 20 s au lieu de
 *   bloquer (le pooler en mode transaction refuse `statement_timeout` comme paramètre de connexion) ;
 * - aucune requête préparée nommée : le mode transaction ne les accepte pas, et drizzle n'en crée
 *   pas (pas de `.prepare("nom")` dans le code).
 */
export function getDb(): Db {
  if (!globalThis.__albatreDb) {
    const pool = new Pool({
      connectionString: requireEnv("DATABASE_URL"),
      max: env().DATABASE_POOL_MAX ?? 5,
      idleTimeoutMillis: 5_000,
      connectionTimeoutMillis: 10_000,
      query_timeout: 20_000,
      keepAlive: true,
    });
    // Erreur sur une connexion inactive (coupée par le pooler) : sans écouteur, le processus s'arrêterait.
    pool.on("error", (err) => captureError(err, { source: "base", etape: "connexion-inactive" }));
    attachDatabasePool(pool);
    globalThis.__albatreDb = drizzle({ client: pool, schema: fullSchema }) as unknown as Db;
  }
  return globalThis.__albatreDb;
}

export type { Db, DbOrTx } from "./types";
