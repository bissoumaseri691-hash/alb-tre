import { and, eq } from "drizzle-orm";
import { users } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { getSetting } from "@/lib/settings";
import { sanitizeErrorMessage } from "@/lib/messaging/sanitize";
import { whatsappRecipient } from "./callback";
import { formatTelegramMessage, formatWhatsAppNotification, type InternalNotification } from "./format";
import type { TelegramClient } from "./telegram";
import type { WhatsAppClient } from "./whatsapp";

/** Dépendances de notifyOwners (injectées : base, clients WhatsApp et Telegram, URL du tableau de bord). */
export type NotifyDeps = {
  db: DbOrTx;
  telegram: TelegramClient;
  /** Absent (tests, scripts) : rien ne part par WhatsApp. */
  whatsapp?: WhatsAppClient;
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
 * Envoie une notification interne à chaque propriétaire actif : WhatsApp d'abord (modèle
 * `notifications.whatsappModeleNotification`, au numéro de son compte), Telegram en secours (si
 * `notifications.telegramActif` et un identifiant Telegram). Le compte Telegram du dirigeant est
 * limité depuis le 6 décembre 2026 : WhatsApp est le canal normal.
 *
 * - Modèle WhatsApp vide ou WhatsApp non configuré, et Telegram coupé => rien n'est envoyé.
 * - Les notifications internes partent AUSSI en mode simulation global, préfixées « [SIMULATION] ».
 * - Un échec d'envoi n'interrompt jamais le pipeline : il est journalisé (sans secret) et compté.
 *   `reportError` (optionnel, ex. `captureError` de lib/observability) le remonte en plus à Sentry.
 */
export async function notifyOwners(deps: NotifyDeps, n: InternalNotification): Promise<{ sent: number; failed: number }> {
  try {
    const notifications = await getSetting(deps.db, "notifications");
    const template = notifications.whatsappModeleNotification;
    const whatsappOn = Boolean(deps.whatsapp?.configured && template);
    if (!whatsappOn && !notifications.telegramActif) return { sent: 0, failed: 0 };

    const agents = await getSetting(deps.db, "agents");
    const opts = { simulation: agents.simulationGlobale };
    // Les deux formats valident la notification (chemin relatif, aucun champ de coordonnée).
    const text = formatTelegramMessage(n, deps.appUrl, opts);
    const wa = formatWhatsAppNotification(n, opts);

    const owners = await deps.db
      .select({ id: users.id, phone: users.phone, chatId: users.telegramChatId })
      .from(users)
      .where(and(eq(users.role, "proprietaire"), eq(users.active, true)));

    let sent = 0;
    let failed = 0;
    for (const owner of owners) {
      const to = whatsappRecipient(owner.phone);
      if (whatsappOn && deps.whatsapp && to) {
        try {
          await deps.whatsapp.sendTemplate({ to, template, language: notifications.whatsappLangue, bodyParams: wa.bodyParams, urlSuffix: wa.urlSuffix });
          sent += 1;
          continue;
        } catch (err) {
          report(deps, "[notify] Échec d'une notification WhatsApp", err, { userId: owner.id, kind: n.kind, canal: "whatsapp" });
        }
      }
      // Secours Telegram.
      if (notifications.telegramActif && owner.chatId) {
        try {
          await deps.telegram.sendMessage(owner.chatId, text);
          sent += 1;
          continue;
        } catch (err) {
          report(deps, "[notify] Échec d'une notification Telegram", err, { userId: owner.id, kind: n.kind, canal: "telegram" });
          failed += 1;
          continue;
        }
      }
      if (whatsappOn && to) failed += 1;
    }
    return { sent, failed };
  } catch (err) {
    // Notification invalide ou base indisponible : on le signale sans bloquer l'appelant.
    report(deps, "[notify] Notification interne impossible", err, { kind: n.kind });
    return { sent: 0, failed: 1 };
  }
}
