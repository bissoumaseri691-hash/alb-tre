/**
 * lib/notify — notifications internes (Telegram ; WhatsApp pour l'alerte de rappel) : prénom,
 * service, montant, commune et lien uniquement.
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
  sanitizeCity,
  NOTIFICATION_KIND_LABELS,
  NOTIFICATION_KINDS,
  type InternalNotification,
  type PubStats,
  type NotificationKind,
} from "./format";
export { notifyOwners, type NotifyDeps } from "./owners";
export {
  createFakeWhatsAppClient,
  createWhatsAppClient,
  templateParam,
  WhatsAppError,
  type FakeWhatsAppClient,
  type WhatsAppClient,
  type WhatsAppTemplateMessage,
} from "./whatsapp";
export {
  CALLED_BACK_STATUSES,
  CALLBACK_EVENT_TYPE,
  isCalledBack,
  planCallbackAlert,
  sendCallbackAlert,
  whatsappRecipient,
  type CallbackDeps,
  type CallbackKind,
  type CallbackPlan,
  type CallbackSendResult,
} from "./callback";
