/**
 * Lecture de la boîte de la société (IONOS) en IMAP, pour les réponses de prospection.
 * Doc IONOS France vérifiée le 13 décembre 2026 (« Messagerie IONOS : Données de serveur pour
 * IMAP, POP3 et SMTP ») : `imap.ionos.fr`, port 993, SSL/TLS, TLS 1.2 au moins. Identifiants :
 * ceux de la boîte (SMTP_USER, SMTP_PASSWORD), jamais écrits dans le code ni les journaux.
 *
 * Lecture seule : la boîte est ouverte en lecture (EXAMINE), les emails sont lus sans être
 * marqués comme lus (BODY.PEEK, imapflow 2.12) ; rien n'est déplacé ni supprimé.
 */
import { ImapFlow } from "imapflow";
import { env, type Env } from "@/lib/env";
import { parseInboundMail, type InboundMail, type MailboxReader } from "@/lib/veille/replies";

export const DEFAULT_IMAP_PORT = 993;
/** Emails lus par passage, au plus (les plus récents de la fenêtre). */
export const MAX_MAILS_PER_RUN = 200;
/** Taille lue par email : le texte suffit, les pièces jointes sont tronquées. */
export const MAX_MAIL_BYTES = 300_000;

export function isImapConfigured(e: Pick<Env, "IMAP_HOST" | "SMTP_USER" | "SMTP_PASSWORD"> = env()): boolean {
  return Boolean(e.IMAP_HOST && e.SMTP_USER && e.SMTP_PASSWORD);
}

export function createImapMailboxReader(e: Pick<Env, "IMAP_HOST" | "IMAP_PORT" | "SMTP_USER" | "SMTP_PASSWORD"> = env()): MailboxReader {
  return {
    async recent(since: Date): Promise<InboundMail[]> {
      if (!e.IMAP_HOST || !e.SMTP_USER || !e.SMTP_PASSWORD) throw new Error("Boîte IMAP non branchée (IMAP_HOST, SMTP_USER, SMTP_PASSWORD).");
      const client = new ImapFlow({
        host: e.IMAP_HOST,
        port: e.IMAP_PORT ?? DEFAULT_IMAP_PORT,
        secure: true,
        auth: { user: e.SMTP_USER, pass: e.SMTP_PASSWORD },
        logger: false,
        disableAutoIdle: true,
        connectionTimeout: 15_000,
        greetingTimeout: 15_000,
        socketTimeout: 60_000,
      });
      await client.connect();
      try {
        const lock = await client.getMailboxLock("INBOX", { readOnly: true });
        try {
          const uids = await client.search({ since }, { uid: true });
          if (!uids || uids.length === 0) return [];
          const out: InboundMail[] = [];
          for await (const msg of client.fetch(uids.slice(-MAX_MAILS_PER_RUN), { uid: true, source: { maxLength: MAX_MAIL_BYTES } }, { uid: true })) {
            if (!msg.source) continue;
            try {
              out.push(await parseInboundMail(msg.source));
            } catch {
              // Email illisible : ignoré (il reste dans la boîte).
            }
          }
          return out;
        } finally {
          lock.release();
        }
      } finally {
        await client.logout().catch(() => client.close());
      }
    },
  };
}
