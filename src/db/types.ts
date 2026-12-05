import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type * as schema from "./schema";
import type * as relations from "./relations";

export type FullSchema = typeof schema & typeof relations;

/**
 * Type commun aux connexions réelles (postgres-js / Supabase) et de test (PGlite).
 * Toute la logique métier reçoit un `Db` en paramètre : jamais d'import direct du client
 * dans les fonctions testées.
 */
export type Db = PgDatabase<PgQueryResultHKT, FullSchema>;

/** Transaction ou base : utilisable partout où l'on écrit. */
export type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];
