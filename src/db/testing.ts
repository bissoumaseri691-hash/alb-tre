/**
 * Base de test : Postgres en mémoire (PGlite) + toutes les migrations du dossier `drizzle/`.
 * Utilisée par Vitest ; prouve aussi que les migrations se rejouent sur une base vide.
 */
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { fullSchema } from "./full-schema";
import type { Db } from "./types";

export type TestDb = { db: Db; client: PGlite; close: () => Promise<void> };

export async function createTestDb(): Promise<TestDb> {
  const client = new PGlite();
  const db = drizzle(client, { schema: fullSchema });
  await migrate(db, { migrationsFolder: path.resolve(process.cwd(), "drizzle") });
  return {
    db: db as unknown as Db,
    client,
    close: () => client.close(),
  };
}
