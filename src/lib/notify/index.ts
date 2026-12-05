/**
 * lib/notify — notifications internes (Telegram) : prénom, service, montant et lien uniquement.
 */
export {
  createFakeTelegramClient,
  createTelegramClient,
  TELEGRAM_MAX_TEXT_LENGTH,
  TelegramError,
  type FakeTelegramClient,
  type TelegramClient,
  type TelegramClientOptions,
} from "./telegram";
export {
  formatAmountEur,
  formatTelegramMessage,
  NOTIFICATION_KIND_LABELS,
  NOTIFICATION_KINDS,
  type InternalNotification,
  type NotificationKind,
} from "./format";
export { notifyOwners, type NotifyDeps } from "./owners";
