import { createHash } from "node:crypto";
import { createTransport } from "nodemailer";
import { normalizeEmail } from "@/lib/crm/normalize";
import { env, type Env } from "@/lib/env";
import { ProviderConfigError, ProviderError, type EmailProvider } from "./providers";

/**
 * Envoi par la boîte email de la société (SMTP), réservé à la prospection B2B.
 *
 * Pourquoi pas Resend : sa politique d'utilisation interdit tout email non sollicité, prospection
 * des professionnels comprise (https://resend.com/legal/acceptable-use, lue le 13 décembre 2026).
 * La prospection part donc de la boîte IONOS de la société, comme un email écrit à la main, et
 * les réponses y arrivent directement.
 *
 * Doc IONOS France vérifiée le 13 décembre 2026
 * (https://www.ionos.fr/assistance/email/sujets-generaux/messagerie-ionos-donnees-de-serveur-pour-imap-pop3-et-smtp/) :
 * `smtp.ionos.fr`, port 465 en SSL/TLS (587 en STARTTLS si le 465 est bloqué), identifiant =
 * adresse complète ; expéditeur du même domaine que la boîte. Limites (même date,
 * « restrictions concernant l'envoi d'e-mails en masse ») : 50 emails par heure la première
 * semaine de la boîte, 100 la deuxième, 400 jusqu'à 30 jours, 500 ensuite (« 450 Mail send
 * limit exceeded » au-delà). Vercel ne bloque que le port 25.
 *
 * SMTP n'a pas de clé d'idempotence : la protection reste la clé unique en base
 * (`messages.idempotency_key`) et le verrou d'envoi de lib/messaging/send. Le Message-ID est
 * dérivé de cette clé : un éventuel doublon serait reconnu comme le même message.
 *
 * Hors production, tout part vers EMAIL_REDIRECT_TO (comme Resend) ; sans redirection, refus.
 */

export const DEFAULT_SMTP_PORT = 465;

/** Message tel que remis au transport SMTP (sous-ensemble des options de nodemailer). */
export type SmtpMail = {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  bcc?: string;
  headers?: Record<string, string>;
  messageId: string;
  inReplyTo?: string;
  references?: string[];
  attachments?: Array<{ filename: string; content: Buffer; contentType?: string }>;
};

export type SmtpSendInfo = { messageId?: string; accepted?: unknown[]; rejected?: unknown[] };

/** Transport injectable (tests) ; par défaut, nodemailer. */
export type SmtpTransportLike = { sendMail(mail: SmtpMail): Promise<SmtpSendInfo> };

export type SmtpConfig = { host: string; port: number; user: string; password: string; from: string };

export type SmtpProviderOptions = {
  transport?: SmtpTransportLike;
  config?: Partial<SmtpConfig>;
  appEnv?: Env["APP_ENV"];
  /** Redirection hors production (sinon EMAIL_REDIRECT_TO). */
  redirectTo?: string;
};

/** Vrai si la boîte d'envoi de la prospection est branchée (hôte, identifiant et mot de passe). */
export function isSmtpConfigured(e: Pick<Env, "SMTP_HOST" | "SMTP_USER" | "SMTP_PASSWORD"> = env()): boolean {
  return Boolean(e.SMTP_HOST && e.SMTP_USER && e.SMTP_PASSWORD);
}

/** Adresse d'un expéditeur « Nom <adresse> » ou « adresse », normalisée ; null si illisible. */
export function senderAddress(from: string): string | null {
  const m = /<([^<>]+)>\s*$/.exec(from);
  return normalizeEmail(m ? m[1] : from);
}

function domainOf(address: string): string {
  return address.slice(address.lastIndexOf("@") + 1);
}

/** Configuration complète, ou erreur claire (rien n'est envoyé). */
export function resolveSmtpConfig(override: Partial<SmtpConfig> = {}, e: Env = env()): SmtpConfig {
  const host = override.host ?? e.SMTP_HOST;
  const user = override.user ?? e.SMTP_USER;
  const password = override.password ?? e.SMTP_PASSWORD;
  if (!host || !user || !password) {
    throw new ProviderConfigError(
      "Boîte d'envoi de la prospection non branchée : SMTP_HOST, SMTP_USER et SMTP_PASSWORD sont nécessaires (Vercel > Settings > Environment Variables).",
    );
  }
  const userAddress = normalizeEmail(user);
  if (!userAddress) throw new ProviderConfigError("SMTP_USER doit être l'adresse email complète de la boîte.");
  const from = override.from ?? e.PROSPECTION_EMAIL_FROM ?? user;
  const fromAddress = senderAddress(from);
  if (!fromAddress) throw new ProviderConfigError("PROSPECTION_EMAIL_FROM illisible : écrire « Nom <adresse> » ou l'adresse seule.");
  // IONOS n'accepte qu'un expéditeur du domaine de la boîte authentifiée.
  if (domainOf(fromAddress) !== domainOf(userAddress)) {
    throw new ProviderConfigError("PROSPECTION_EMAIL_FROM doit être sur le même domaine que la boîte (SMTP_USER).");
  }
  return { host, port: override.port ?? e.SMTP_PORT ?? DEFAULT_SMTP_PORT, user: userAddress, password, from };
}

/** Options du transport nodemailer : 465 = TLS d'emblée, autre port = STARTTLS obligatoire. */
export function smtpTransportOptions(config: SmtpConfig) {
  const implicitTls = config.port === 465;
  return {
    host: config.host,
    port: config.port,
    secure: implicitTls,
    requireTLS: !implicitTls,
    auth: { user: config.user, pass: config.password },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  };
}

/** Message-ID stable, dérivé de la clé d'idempotence (jamais d'email ni d'identifiant en clair). */
export function stableMessageId(idempotencyKey: string, fromAddress: string): string {
  const hash = createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 32);
  return `<${hash}@${domainOf(fromAddress)}>`;
}

type SmtpErrorLike = { code?: unknown; responseCode?: unknown; message?: unknown };

/** Erreur SMTP traduite pour l'équipe (code serveur gardé, jamais le mot de passe ni d'adresse). */
function describeSmtpError(err: unknown): { message: string; status: number | null } {
  const e = (typeof err === "object" && err !== null ? err : {}) as SmtpErrorLike;
  const status = typeof e.responseCode === "number" ? e.responseCode : null;
  const code = typeof e.code === "string" ? e.code : null;
  const raw = typeof e.message === "string" ? e.message : String(err);
  if (code === "EAUTH" || status === 535) return { message: "identifiant ou mot de passe refusé par le serveur (SMTP_USER, SMTP_PASSWORD).", status };
  if (status === 450 && /limit/i.test(raw)) return { message: "limite d'envoi horaire de la boîte atteinte : nouvel essai plus tard.", status };
  if (code === "ETIMEDOUT" || code === "ECONNECTION" || code === "ESOCKET" || code === "EDNS") {
    return { message: `serveur injoignable (${code}).`, status };
  }
  return { message: `${status ? `code ${status} : ` : ""}${raw}`, status };
}

export function createSmtpEmailProvider(opts: SmtpProviderOptions = {}): EmailProvider {
  let transport: SmtpTransportLike | undefined = opts.transport;

  return {
    async send(m) {
      const e = env();
      const appEnv = opts.appEnv ?? e.APP_ENV;
      const config = resolveSmtpConfig(opts.config, e);

      let to = m.to;
      let subject = m.subject;
      if (appEnv !== "production") {
        const redirect = normalizeEmail(opts.redirectTo ?? e.EMAIL_REDIRECT_TO);
        if (!redirect) {
          throw new ProviderConfigError(
            `En environnement « ${appEnv} », EMAIL_REDIRECT_TO (adresse valide) est obligatoire : aucun email ne part vers un vrai destinataire hors production.`,
          );
        }
        to = redirect;
        subject = `[${appEnv}] ${m.subject}`;
      }

      transport ??= createTransport(smtpTransportOptions(config)) as SmtpTransportLike;
      const messageId = stableMessageId(m.idempotencyKey, senderAddress(config.from) ?? config.user);
      let info: SmtpSendInfo;
      try {
        info = await transport.sendMail({
          from: config.from,
          to,
          subject,
          text: m.text,
          ...(m.html ? { html: m.html } : {}),
          ...(m.replyTo ? { replyTo: m.replyTo } : {}),
          // Copie cachée : en production seulement (ailleurs, tout part vers EMAIL_REDIRECT_TO).
          ...(m.bcc && appEnv === "production" ? { bcc: m.bcc } : {}),
          ...(m.headers ? { headers: m.headers } : {}),
          messageId,
          // Relance : même conversation que les emails précédents chez le destinataire.
          ...(m.thread ? { inReplyTo: m.thread.inReplyTo, references: m.thread.references } : {}),
          ...(m.attachments && m.attachments.length > 0
            ? {
                attachments: m.attachments.map((a) => ({
                  filename: a.filename,
                  content: Buffer.from(a.content),
                  ...(a.contentType ? { contentType: a.contentType } : {}),
                })),
              }
            : {}),
        });
      } catch (err) {
        const { message, status } = describeSmtpError(err);
        throw new ProviderError("smtp", message, status);
      }
      if ((info.accepted?.length ?? 0) === 0 && (info.rejected?.length ?? 0) > 0) {
        throw new ProviderError("smtp", "destinataire refusé par le serveur.");
      }
      return { providerId: typeof info.messageId === "string" && info.messageId ? info.messageId : messageId };
    },
  };
}
