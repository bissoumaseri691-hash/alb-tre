import { and, eq, isNotNull } from "drizzle-orm";
import { users } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { getSetting } from "@/lib/settings";
import { sanitizeErrorMessage } from "@/lib/messaging/sanitize";
import { formatTelegramMessage, type InternalNotification } from "./format";
import type { TelegramClient } from "./telegram";

/** Dépendances de notifyOwners (injectées : base, client Telegram, URL du tableau de bord). */
export type NotifyDeps = {
  db: DbOrTx;
  telegram: TelegramClient;
  appUrl: string;
  reportError?: (err: unknown, context: Record<string, unknown>) => void;
};

function report(deps: NotifyDeps, message: string, err: unknown, context: Record<string, unknown>): void {
  console.error(message, { ...context, error: sanitizeErrorMessage(err) });
  try {
    deps.reportError?.(err, { source: "notify", ...context });
  } catch {
    // Le signalement lui-même ne doit jamais faire échouer l'appelant.
  }
}

/**
 * Envoie une notification interne aux propriétaires actifs ayant un identifiant Telegram.
 *
 * - Réglage `notifications.telegramActif` à false => rien n'est envoyé.
 * - Les notifications internes partent AUSSI en mode simulation global, préfixées « [SIMULATION] ».
 * - Un échec Telegram n'interrompt jamais le pipeline : il est journalisé (sans secret) et compté.
 *   `reportError` (optionnel, ex. `captureError` de lib/observability) le remonte en plus à Sentry.
 */
export async function notifyOwners(deps: NotifyDeps, n: InternalNotification): Promise<{ sent: number; failed: number }> {
  try {
    const notifications = await getSetting(deps.db, "notifications");
    if (!notifications.telegramActif) return { sent: 0, failed: 0 };

    const agents = await getSetting(deps.db, "agents");
    const text = formatTelegramMessage(n, deps.appUrl, { simulation: agents.simulationGlobale });

    const owners = await deps.db
      .select({ id: users.id, chatId: users.telegramChatId })
      .from(users)
      .where(and(eq(users.role, "proprietaire"), eq(users.active, true), isNotNull(users.telegramChatId)));

    let sent = 0;
    let failed = 0;
    for (const owner of owners) {
      if (!owner.chatId) continue;
      try {
        await deps.telegram.sendMessage(owner.chatId, text);
        sent += 1;
      } catch (err) {
        failed += 1;
        report(deps, "[notify] Échec d'une notification Telegram", err, { userId: owner.id, kind: n.kind });
      }
    }
    return { sent, failed };
  } catch (err) {
    // Notification invalide ou base indisponible : on le signale sans bloquer l'appelant.
    report(deps, "[notify] Notification Telegram impossible", err, { kind: n.kind });
    return { sent: 0, failed: 1 };
  }
}
