/**
 * lib/messaging — envoi des messages sortants (email, SMS) avec tous les garde-fous :
 * mention IA, opposition, consentement, validation humaine, simulation, idempotence.
 */
export {
  createBrevoSmsProvider,
  createFakeEmailProvider,
  createFakeSmsProvider,
  createResendEmailProvider,
  BREVO_SMS_ENDPOINT,
  ProviderConfigError,
  ProviderError,
  type BrevoProviderOptions,
  type EmailAttachment,
  type EmailMessage,
  type EmailProvider,
  type FakeEmailProvider,
  type FakeSmsProvider,
  type ResendEmailsClient,
  type ResendProviderOptions,
  type SmsMessage,
  type SmsProvider,
} from "./providers";
export {
  createSmtpEmailProvider,
  DEFAULT_SMTP_PORT,
  isSmtpConfigured,
  senderAddress,
  type SmtpProviderOptions,
  type SmtpTransportLike,
} from "./smtp";
export { aiDisclosurePrefix, ensureAiDisclosure } from "./disclosure";
export { extractTemplateVariables, findUnknownTemplateVariables, renderTemplate, TemplateRenderError } from "./render";
export {
  addOptOut,
  hashOptOutValue,
  InvalidOptOutValueError,
  isAnyOptedOut,
  isOptedOut,
  normalizeOptOutValue,
} from "./opt-out";
export { createSignedToken, MAX_TOKEN_LENGTH, verifySignedToken, type TokenPayload } from "./tokens";
export {
  chooseChannel,
  isWithinSmsWindow,
  nextSmsWindowStart,
  type ChannelChoice,
  type ChannelPrefs,
} from "./channel";
export {
  DEFAULT_TEMPLATES,
  isProspectionFollowUp,
  isProspectionTemplate,
  PROSPECTION_FOLLOW_UP_KEYS,
  PROSPECTION_TEMPLATE_KEYS,
  seedDefaultTemplates,
  SYSTEM_TEMPLATE_VARIABLES,
  TEMPLATE_KEYS,
  TEMPLATE_LABELS,
  TEMPLATE_VARIABLES,
  type DefaultTemplate,
  type ProspectionFollowUpKey,
  type ProspectionTemplateKey,
  type TemplateKey,
  type TemplateVariable,
} from "./templates";
export {
  ApprovalNotGrantedError,
  BLOCK_REASONS,
  buildEmailFooter,
  defaultSendModeResolver,
  EN_FILE_LEASE_MS,
  MessageSendError,
  SEND_PURPOSES,
  sendApprovedMessage,
  sendTemplatedMessage,
  TemplateNotFoundError,
  type MessagingDeps,
  type SendMode,
  type SendModeResolver,
  type SendOutcome,
  type SendPurpose,
  type SendTemplatedInput,
} from "./send";
export {
  buildOneClickUnsubscribeUrl,
  buildUnsubscribeUrl,
  createUnsubscribeToken,
  maskUnsubscribeTarget,
  ONE_CLICK_UNSUBSCRIBE_PATH,
  processUnsubscribe,
  readUnsubscribeToken,
  UNSUBSCRIBE_PATH,
  UNSUBSCRIBE_PURPOSE,
  UNSUBSCRIBE_TOKEN_TTL_SECONDS,
  type UnsubscribeResult,
  type UnsubscribeTarget,
} from "./unsubscribe";
export { maskEmail, maskPhone, maskRecipient, sanitizeErrorMessage, sanitizeFirstName } from "./sanitize";
export { renderEmailHtml, type EmailHtmlInput } from "./html";
export { withDe } from "./french";
export { emailAssets } from "./email-assets";
export { EMAIL_CONTENT_WIDTH, type EmailImage, type EmailLayout } from "./html";
export { stripAiDisclosure } from "./disclosure";
