import { and, gte, lt, sql } from "drizzle-orm";
import { agentRuns } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { getSetting } from "@/lib/settings";
import { monthBoundsInTimeZone } from "./month";

/**
 * Coût IA cumulé (micro-euros) du mois civil en cours, dans le fuseau des réglages
 * (`horaires.fuseau`, « Europe/Paris » par défaut). Tous agents confondus.
 */
export async function monthlyAiCostMicroEur(db: DbOrTx, now: Date): Promise<number> {
  const { fuseau } = await getSetting(db, "horaires");
  const { start, end } = monthBoundsInTimeZone(now, fuseau);
  const [row] = await db
    .select({ total: sql<string | number>`coalesce(sum(${agentRuns.costMicroEur}), 0)` })
    .from(agentRuns)
    .where(and(gte(agentRuns.createdAt, start), lt(agentRuns.createdAt, end)));
  const total = Number(row?.total ?? 0);
  if (!Number.isSafeInteger(total)) {
    throw new Error(`Coût IA mensuel hors limites (${String(row?.total)})`);
  }
  return total;
}
