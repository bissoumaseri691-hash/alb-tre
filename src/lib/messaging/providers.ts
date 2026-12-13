import { Resend, type CreateEmailOptions, type CreateEmailRequestOptions, type CreateEmailResponse } from "resend";
import { z } from "zod";
import { normalizeEmail, normalizePhone } from "@/lib/crm/normalize";
import { env, type Env } from "@/lib/env";
import { isGsm7 } from "./gsm";
import { sanitizeErrorMessage } from "./sanitize";

/**
 * Fournisseurs d'envoi. La logique métier ne dépend que des interfaces ; les fonctions
 * Inngest et les routes construisent les vrais fournisseurs, les tests utilisent les faux.
 *
 * Sécurité hors production : en `staging`, `development` et `test`, AUCUN message ne part
 * vers un vrai destinataire : tout email est redirigé vers EMAIL_REDIRECT_TO et tout SMS vers
 * SMS_REDIRECT_TO ; sans variable de redirection, l'envoi est refusé. Sans clé d'API, l'envoi
 * lève une erreur claire (utiliser un faux fournisseur ou le mode simulation).
 */

/** Pièce jointe d'un email (ex. PDF du devis). */
export type EmailAttachment = { filename: string; content: Uint8Array; contentType?: string };

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  idempotencyKey: string;
  /** Adresse de réponse (email de la société) : l'expéditeur du domaine n'a pas de boîte de réception. */
  replyTo?: string;
  headers?: Record<string, string>;
  attachments?: EmailAttachment[];
  /**
   * Conversation (relance de prospection) : Message-ID des emails déjà partis, du plus ancien au
   * plus récent. La boîte SMTP les pose en In-Reply-To et References.
   */
  thread?: { inReplyTo: string; references: string[] };
  /** Copie cachée (prospection) : le dirigeant reçoit chaque email tel qu'il est parti. */
  bcc?: string;
};
export type SmsMessage = { to: string; text: string; idempotencyKey: string };

export interface EmailProvider {
  send(m: EmailMessage): Promise<{ providerId: string }>;
}
export interface SmsProvider {
  send(m: SmsMessage): Promise<{ providerId: string }>;
}

/** Erreur de configuration (clé, expéditeur ou redirection manquante) : rien n'a été envoyé. */
export class ProviderConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderConfigError";
  }
}

const PROVIDER_NAMES = { resend: "Resend", brevo: "Brevo", smtp: "Boîte email (SMTP)" } as const;

/** Erreur renvoyée par le fournisseur. Le message est nettoyé (ni secret, ni coordonnées). */
export class ProviderError extends Error {
  constructor(
    public readonly provider: "resend" | "brevo" | "smtp",
    message: string,
    public readonly status: number | null = null,
  ) {
    super(sanitizeErrorMessage(`${PROVIDER_NAMES[provider]} : ${message}`));
    this.name = "ProviderError";
  }
}

type AppEnv = Env["APP_ENV"];

function nonProductionNotice(appEnv: AppEnv): string {
  return `environnement « ${appEnv} »`;
}

// ---------------------------------------------------------------------------
// Email : Resend (SDK Node v6, `resend.emails.send(payload, { idempotencyKey })`)
// Doc vérifiée : https://resend.com/docs/api-reference/emails/send-email
// et https://resend.com/docs/dashboard/emails/idempotency-keys (clé <= 256 caractères, 24 h).
// ---------------------------------------------------------------------------

/** Sous-ensemble du client Resend utilisé (injectable en test). */
export type ResendEmailsClient = {
  emails: {
    send(payload: CreateEmailOptions, options?: CreateEmailRequestOptions): Promise<CreateEmailResponse>;
  };
};

export type ResendProviderOptions = {
  client?: ResendEmailsClient;
  apiKey?: string;
  from?: string;
  appEnv?: AppEnv;
  /** Redirection hors production (sinon EMAIL_REDIRECT_TO). */
  redirectTo?: string;
};

const ResendSuccessSchema = z.object({ id: z.string().min(1) });

export function createResendEmailProvider(opts: ResendProviderOptions = {}): EmailProvider {
  let client: ResendEmailsClient | undefined = opts.client;

  return {
    async send(m) {
      const e = env();
      const appEnv = opts.appEnv ?? e.APP_ENV;
      const apiKey = opts.apiKey ?? e.RESEND_API_KEY;
      if (!client && !apiKey) {
        throw new ProviderConfigError(
          appEnv === "production"
            ? "RESEND_API_KEY manquante : impossible d'envoyer un email."
            : `Envoi d'email impossible en ${nonProductionNotice(appEnv)} sans RESEND_API_KEY : utilisez un fournisseur factice ou le mode simulation.`,
        );
      }
      const from = opts.from ?? e.EMAIL_FROM;
      if (!from) throw new ProviderConfigError("EMAIL_FROM manquante : expéditeur des emails non défini.");

      let to = m.to;
      let subject = m.subject;
      if (appEnv !== "production") {
        const redirect = normalizeEmail(opts.redirectTo ?? e.EMAIL_REDIRECT_TO);
        if (!redirect) {
          throw new ProviderConfigError(
            `En ${nonProductionNotice(appEnv)}, EMAIL_REDIRECT_TO (adresse valide) est obligatoire : aucun email ne part vers un vrai destinataire hors production.`,
          );
        }
        to = redirect;
        subject = `[${appEnv}] ${m.subject}`;
      }

      client ??= new Resend(apiKey);
      const payload: CreateEmailOptions = {
        from,
        to,
        subject,
        text: m.text,
        ...(m.html ? { html: m.html } : {}),
        ...(m.replyTo ? { replyTo: m.replyTo } : {}),
        ...(m.headers ? { headers: m.headers } : {}),
        // SDK Resend : contenu binaire accepté (envoyé en base64), type déduit du nom ou imposé.
        ...(m.attachments && m.attachments.length > 0
          ? {
              attachments: m.attachments.map((a) => ({
                filename: a.filename,
                content: Buffer.from(a.content),
                ...(a.contentType ? { contentType: a.contentType } : {}),
              })),
            }
          : {}),
      };
      const res = await client.emails.send(payload, { idempotencyKey: m.idempotencyKey });
      if (res.error) {
        throw new ProviderError(
          "resend",
          `${res.error.name}${res.error.statusCode ? ` (HTTP ${res.error.statusCode})` : ""} : ${res.error.message}`,
          res.error.statusCode,
        );
      }
      const parsed = ResendSuccessSchema.safeParse(res.data);
      if (!parsed.success) throw new ProviderError("resend", "réponse inattendue (identifiant absent).");
      return { providerId: parsed.data.id };
    },
  };
}

// ---------------------------------------------------------------------------
// SMS : Brevo, API transactionnelle (fetch, en-tête `api-key`)
// Doc vérifiée : https://developers.brevo.com/docs/transactional-sms-endpoints
// POST https://api.brevo.com/v3/transactionalSMS/send (remplace /transactionalSMS/sms, déprécié en 2025)
// Corps : sender (<= 11 alphanumériques ou 15 chiffres), recipient (indicatif pays, sans « + »),
// content, type "transactional", unicodeEnabled. Réponse 201 : { messageId }.
// Brevo ne documente pas de clé d'idempotence : la protection est la clé unique en base
// (`messages.idempotency_key`) et le verrou d'envoi de lib/messaging/send.
// ---------------------------------------------------------------------------

export const BREVO_SMS_ENDPOINT = "https://api.brevo.com/v3/transactionalSMS/send";

export type BrevoProviderOptions = {
  fetch?: typeof fetch;
  apiKey?: string;
  sender?: string;
  appEnv?: AppEnv;
  /** Redirection hors production (sinon SMS_REDIRECT_TO). */
  redirectTo?: string;
  timeoutMs?: number;
};

const BrevoSuccessSchema = z.object({ messageId: z.union([z.number(), z.string().min(1)]) });
const BrevoErrorSchema = z.object({ code: z.string().optional(), message: z.string().optional() });
const SENDER_RE = /^(?:[A-Za-z0-9 ]{1,11}|\d{1,15})$/;

export function createBrevoSmsProvider(opts: BrevoProviderOptions = {}): SmsProvider {
  return {
    async send(m) {
      const e = env();
      const appEnv = opts.appEnv ?? e.APP_ENV;
      const apiKey = opts.apiKey ?? e.BREVO_API_KEY;
      if (!apiKey) {
        throw new ProviderConfigError(
          appEnv === "production"
            ? "BREVO_API_KEY manquante : impossible d'envoyer un SMS."
            : `Envoi de SMS impossible en ${nonProductionNotice(appEnv)} sans BREVO_API_KEY : utilisez un fournisseur factice ou le mode simulation.`,
        );
      }
      const sender = opts.sender ?? e.SMS_SENDER;
      if (!sender || !SENDER_RE.test(sender)) {
        throw new ProviderConfigError("SMS_SENDER manquant ou invalide (11 caractères alphanumériques ou 15 chiffres au plus).");
      }

      let target = m.to;
      if (appEnv !== "production") {
        const redirect = normalizePhone(opts.redirectTo ?? e.SMS_REDIRECT_TO);
        if (!redirect) {
          throw new ProviderConfigError(
            `En ${nonProductionNotice(appEnv)}, SMS_REDIRECT_TO (numéro valide) est obligatoire : aucun SMS ne part vers un vrai destinataire hors production.`,
          );
        }
        target = redirect;
      }
      const e164 = normalizePhone(target);
      if (!e164) throw new ProviderError("brevo", "numéro du destinataire invalide.");

      const fetchImpl = opts.fetch ?? fetch;
      let res: Response;
      try {
        res = await fetchImpl(BREVO_SMS_ENDPOINT, {
          method: "POST",
          headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            sender,
            recipient: e164.replace(/^\+/, ""),
            content: m.text,
            type: "transactional",
            unicodeEnabled: !isGsm7(m.text),
          }),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
        });
      } catch (err) {
        throw new ProviderError("brevo", `échec réseau (${err instanceof Error ? err.name : "inconnu"}).`);
      }

      const json: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const detail = BrevoErrorSchema.safeParse(json);
        const code = detail.success && detail.data.code ? ` ${detail.data.code}` : "";
        const message = detail.success && detail.data.message ? ` : ${detail.data.message}` : "";
        throw new ProviderError("brevo", `HTTP ${res.status}${code}${message}`, res.status);
      }
      const parsed = BrevoSuccessSchema.safeParse(json);
      if (!parsed.success) throw new ProviderError("brevo", "réponse inattendue (messageId absent).", res.status);
      return { providerId: String(parsed.data.messageId) };
    },
  };
}

// ---------------------------------------------------------------------------
// Faux fournisseurs (tests, démonstration) : n'envoient rien, gardent la trace des appels.
// ---------------------------------------------------------------------------

export type FakeEmailProvider = EmailProvider & {
  sent: Array<{ to: string; subject: string; text: string; html?: string; idempotencyKey: string; replyTo?: string; headers?: Record<string, string>; attachments?: EmailAttachment[]; thread?: EmailMessage["thread"]; bcc?: string }>;
  /** Nombre d'appels à send(), réussis ou non. */
  calls: number;
  /** Fait échouer les `count` prochains appels. */
  failNext(count?: number, error?: Error): void;
};

export type FakeSmsProvider = SmsProvider & {
  sent: Array<{ to: string; text: string; idempotencyKey: string }>;
  calls: number;
  failNext(count?: number, error?: Error): void;
};

function failureQueue() {
  let remaining = 0;
  let failure: Error = new Error("Échec simulé du fournisseur");
  return {
    arm(count = 1, error?: Error) {
      remaining = count;
      failure = error ?? new Error("Échec simulé du fournisseur");
    },
    maybeThrow() {
      if (remaining > 0) {
        remaining -= 1;
        throw failure;
      }
    },
  };
}

export function createFakeEmailProvider(): FakeEmailProvider {
  const failures = failureQueue();
  const provider: FakeEmailProvider = {
    sent: [],
    calls: 0,
    failNext: (count, error) => failures.arm(count, error),
    async send(m) {
      provider.calls += 1;
      failures.maybeThrow();
      provider.sent.push({
        to: m.to,
        subject: m.subject,
        text: m.text,
        ...(m.html ? { html: m.html } : {}),
        idempotencyKey: m.idempotencyKey,
        headers: m.headers,
        ...(m.replyTo ? { replyTo: m.replyTo } : {}),
        ...(m.attachments ? { attachments: m.attachments } : {}),
        ...(m.thread ? { thread: m.thread } : {}),
        ...(m.bcc ? { bcc: m.bcc } : {}),
      });
      return { providerId: `fake-email-${provider.sent.length}` };
    },
  };
  return provider;
}

export function createFakeSmsProvider(): FakeSmsProvider {
  const failures = failureQueue();
  const provider: FakeSmsProvider = {
    sent: [],
    calls: 0,
    failNext: (count, error) => failures.arm(count, error),
    async send(m) {
      provider.calls += 1;
      failures.maybeThrow();
      provider.sent.push({ to: m.to, text: m.text, idempotencyKey: m.idempotencyKey });
      return { providerId: `fake-sms-${provider.sent.length}` };
    },
  };
  return provider;
}
