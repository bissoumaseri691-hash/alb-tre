/**
 * Réponses aux emails de prospection, lues dans la boîte de la société (IONOS, IMAP).
 *
 * Les prospects répondent à la boîte qui a envoyé (devis@…), pas à l'application. Toutes les
 * 20 minutes, en journée, le code lit les emails arrivés ces trois derniers jours (lecture
 * seule : rien n'est marqué comme lu, déplacé ni supprimé) et rattache à son prospect :
 * - une RÉPONSE (même conversation : In-Reply-To ou References = Message-ID d'un email de
 *   prospection parti, sinon même adresse que le destinataire) : message entrant sur la fiche,
 *   historique, relances arrêtées et relance en attente de validation annulée ;
 * - une RÉPONSE AUTOMATIQUE (absence, accusé de réception) : notée dans l'historique seulement,
 *   les relances continuent ;
 * - un email NON DISTRIBUÉ (avis du serveur du destinataire) : l'email passe en échec, ce qui
 *   arrête les relances.
 * Les autres emails de la boîte ne sont ni lus en détail ni enregistrés. Aucun texte n'est
 * envoyé à l'IA. Une réponse est une donnée, jamais une instruction.
 *
 * Ignorés : les emails de la boîte elle-même et ceux de l'adresse qui reçoit la copie cachée
 * (`veille.copieProspection`) : le dirigeant qui répond à sa copie reste dans la même
 * conversation, ce n'est pas le prospect qui répond.
 */
import { createHash } from "node:crypto";
import { and, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { simpleParser, type AddressObject, type ParsedMail } from "mailparser";
import { approvals, leadEvents, messages } from "@/db/schema";
import type { Db } from "@/db/types";
import { recordLeadEvent } from "@/lib/crm";
import { normalizeEmail } from "@/lib/crm/normalize";
import { PROSPECTION_FOLLOW_UP_KEYS, PROSPECTION_TEMPLATE_KEYS } from "@/lib/messaging";
import { getSetting } from "@/lib/settings";

export const REPLY_EVENT_TYPE = "reponse_prospection";
export const AUTO_REPLY_EVENT_TYPE = "reponse_automatique_prospection";
export const BOUNCE_EVENT_TYPE = "email_prospection_non_distribue";
/** Fenêtre relue à chaque passage : trois jours (les doublons sont ignorés). */
export const REPLY_WINDOW_DAYS = 3;
/** Emails de prospection auxquels une réponse peut se rattacher : partis depuis 90 jours au plus. */
export const OUTBOUND_WINDOW_DAYS = 90;
export const MAX_REPLY_LENGTH = 4000;
const DAY_MS = 86_400_000;

/** Email lu dans la boîte, réduit à ce qui sert au rattachement. */
export type InboundMail = {
  messageId: string | null;
  /** Message-ID cités (In-Reply-To puis References). */
  inReplyTo: string[];
  from: string | null;
  subject: string | null;
  date: Date | null;
  /** Texte de la réponse, sans la partie citée, 4 000 caractères au plus. */
  text: string;
  auto: boolean;
  /** Avis de non-distribution : adresses refusées et Message-ID cités dans l'avis. */
  bounce: { recipients: string[]; quotedIds: string[] } | null;
};

/** Lecture de la boîte (injectée : IMAP en production, liste fixe dans les tests). */
export type MailboxReader = { recent(since: Date): Promise<InboundMail[]> };

export type ReplyDeps = {
  db: Db;
  reader: MailboxReader;
  now: () => Date;
  /** Adresse de la boîte elle-même (ses propres emails sont ignorés). */
  ownAddress: string | null;
};

export type ReplyRunResult = { lus: number; reponses: number; automatiques: number; nonDistribues: number };

const MESSAGE_ID_RE = /<[^<>\s]{3,250}>/g;

function ids(value: unknown): string[] {
  const text = Array.isArray(value) ? value.join(" ") : typeof value === "string" ? value : "";
  return [...new Set(text.match(MESSAGE_ID_RE) ?? [])];
}

function firstAddress(a: AddressObject | AddressObject[] | undefined): string | null {
  const list = Array.isArray(a) ? a : a ? [a] : [];
  for (const obj of list) for (const v of obj.value ?? []) if (v.address) return normalizeEmail(v.address);
  return null;
}

function header(mail: ParsedMail, name: string): string {
  const v = mail.headers.get(name);
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && "value" in v && typeof v.value === "string") {
    const params = "params" in v && v.params ? Object.entries(v.params as Record<string, string>).map(([k, p]) => `${k}=${p}`) : [];
    return [v.value, ...params].join("; ");
  }
  return "";
}

const AUTO_SUBJECT_RE = /^(r[ée]ponse automatique|absence|absent|out of office|automatic reply|auto(matic)?[- ]?reply|accus[ée] de r[ée]ception|autoreply)\b/i;

/** Réponse automatique (absence, accusé de réception) : RFC 3834 et usages courants. */
function isAutoReply(mail: ParsedMail): boolean {
  const auto = header(mail, "auto-submitted").toLowerCase();
  if (auto && !auto.startsWith("no")) return true;
  if (header(mail, "x-autoreply") || header(mail, "x-autorespond")) return true;
  if (/^(auto_reply|bulk|junk)$/i.test(header(mail, "precedence").trim())) return true;
  return AUTO_SUBJECT_RE.test((mail.subject ?? "").trim());
}

/** Partie citée retirée : « Le … a écrit : », « De : », « -----Original Message----- », lignes « > ». */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    const l = line.trim();
    if (/^(le .{3,200} a [ée]crit\s?:|on .{3,200} wrote:|-{2,}\s*(original message|message d'origine)\s*-{2,}|de\s?:\s.+@|from:\s.+@)/i.test(l)) break;
    if (l.startsWith(">")) continue;
    out.push(line);
  }
  return out
    .join("\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_REPLY_LENGTH);
}

/** Lecture d'un email brut (RFC 5322) : rattachement et texte de la réponse. */
export async function parseInboundMail(source: Buffer | string): Promise<InboundMail> {
  const mail = await simpleParser(source);
  const from = firstAddress(mail.from);
  const contentType = header(mail, "content-type").toLowerCase();
  const local = from?.split("@")[0] ?? "";
  const isBounce = /^(mailer-daemon|postmaster)$/.test(local) || (contentType.includes("multipart/report") && contentType.includes("delivery-status"));
  const raw = typeof source === "string" ? source : source.toString("utf8");
  const bounce = isBounce
    ? {
        recipients: [...new Set([...raw.matchAll(/(?:Final|Original)-Recipient:\s*rfc822;\s*<?([^\s<>;]+@[^\s<>;]+)>?/gi)].map((m) => normalizeEmail(m[1])).filter((x): x is string => Boolean(x)))],
        quotedIds: ids(raw),
      }
    : null;
  return {
    messageId: ids(mail.messageId)[0] ?? null,
    inReplyTo: [...new Set([...ids(mail.inReplyTo), ...ids(mail.references)])],
    from,
    subject: mail.subject?.slice(0, 300) ?? null,
    date: mail.date ?? null,
    text: stripQuoted(mail.text ?? ""),
    auto: !isBounce && isAutoReply(mail),
    bounce,
  };
}

type Outbound = { id: string; leadId: string; contactId: string | null; recipient: string | null; providerId: string; status: string };

/** Clé d'idempotence d'un email reçu (jamais l'adresse en clair). */
function inboundKey(mail: InboundMail): string {
  const basis = mail.messageId ?? `${mail.from ?? ""}|${mail.date?.toISOString() ?? ""}|${mail.subject ?? ""}`;
  return `reponse:${createHash("sha256").update(basis).digest("hex").slice(0, 32)}`;
}

async function eventExists(db: Db, leadId: string, type: string, ref: string): Promise<boolean> {
  const [row] = await db
    .select({ id: leadEvents.id })
    .from(leadEvents)
    .where(and(eq(leadEvents.leadId, leadId), eq(leadEvents.type, type), sql`${leadEvents.data}->>'ref' = ${ref}`))
    .limit(1);
  return Boolean(row);
}

/** Lit la boîte et rattache réponses, réponses automatiques et avis de non-distribution. */
export async function recordProspectReplies(deps: ReplyDeps): Promise<ReplyRunResult> {
  const { db } = deps;
  const now = deps.now();
  const result: ReplyRunResult = { lus: 0, reponses: 0, automatiques: 0, nonDistribues: 0 };

  const outbound: Outbound[] = (
    await db
      .select({ id: messages.id, leadId: messages.leadId, contactId: messages.contactId, recipient: messages.recipient, providerId: messages.providerId, status: messages.status })
      .from(messages)
      .where(
        and(
          eq(messages.direction, "sortant"),
          inArray(messages.templateKey, [...PROSPECTION_TEMPLATE_KEYS]),
          inArray(messages.status, ["envoye", "echec"]),
          isNotNull(messages.providerId),
          isNotNull(messages.leadId),
          gte(messages.sentAt, new Date(now.getTime() - OUTBOUND_WINDOW_DAYS * DAY_MS)),
        ),
      )
  ).map((m) => ({ ...m, leadId: m.leadId!, providerId: m.providerId! }));
  if (outbound.length === 0) return result;
  const byId = new Map(outbound.map((m) => [m.providerId, m]));
  const byRecipient = new Map<string, Outbound>();
  for (const m of outbound) {
    const r = normalizeEmail(m.recipient);
    if (r) byRecipient.set(r, m);
  }

  const ignored = new Set(
    [normalizeEmail(deps.ownAddress), normalizeEmail((await getSetting(db, "veille")).copieProspection)].filter((a): a is string => Boolean(a)),
  );
  const mails = await deps.reader.recent(new Date(now.getTime() - REPLY_WINDOW_DAYS * DAY_MS));
  for (const mail of mails) {
    result.lus += 1;
    if (mail.from && ignored.has(mail.from)) continue;
    const ref = inboundKey(mail);

    if (mail.bounce) {
      const target = mail.bounce.quotedIds.map((id) => byId.get(id)).find(Boolean) ?? mail.bounce.recipients.map((r) => byRecipient.get(r)).find(Boolean);
      if (!target || (await eventExists(db, target.leadId, BOUNCE_EVENT_TYPE, ref))) continue;
      await db.transaction(async (tx) => {
        await tx
          .update(messages)
          .set({ status: "echec", statusDetail: "Adresse refusée par le serveur du destinataire (email non distribué).", updatedAt: now })
          .where(eq(messages.id, target.id));
        await recordLeadEvent(tx, { leadId: target.leadId, type: BOUNCE_EVENT_TYPE, actorType: "agent", actorId: "veille", data: { ref, messageId: target.id } });
      });
      result.nonDistribues += 1;
      continue;
    }

    const target = mail.inReplyTo.map((id) => byId.get(id)).find(Boolean) ?? (mail.from ? byRecipient.get(mail.from) : undefined);
    if (!target) continue;

    if (mail.auto) {
      if (await eventExists(db, target.leadId, AUTO_REPLY_EVENT_TYPE, ref)) continue;
      await recordLeadEvent(db, { leadId: target.leadId, type: AUTO_REPLY_EVENT_TYPE, actorType: "agent", actorId: "veille", data: { ref, objet: mail.subject?.slice(0, 120) ?? null } });
      result.automatiques += 1;
      continue;
    }

    const recorded = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(messages)
        .values({
          leadId: target.leadId,
          contactId: target.contactId,
          direction: "entrant",
          channel: "email",
          recipient: mail.from,
          subject: mail.subject,
          content: mail.text || "(réponse sans texte : voir la boîte email)",
          status: "recu",
          providerId: mail.messageId,
          idempotencyKey: ref,
          sentAt: mail.date ?? now,
        })
        .onConflictDoNothing()
        .returning({ id: messages.id });
      if (!inserted) return false;
      // Relance déjà préparée et pas encore validée : annulée (le prospect a répondu).
      const pending = await tx
        .select({ id: messages.id, approvalId: messages.approvalId })
        .from(messages)
        .where(and(eq(messages.leadId, target.leadId), eq(messages.status, "en_attente_validation"), inArray(messages.templateKey, [...PROSPECTION_FOLLOW_UP_KEYS])));
      if (pending.length > 0) {
        await tx
          .update(messages)
          .set({ status: "bloque", statusDetail: "Le prospect a répondu : relance annulée.", updatedAt: now })
          .where(inArray(messages.id, pending.map((p) => p.id)));
        const approvalIds = pending.map((p) => p.approvalId).filter((x): x is string => Boolean(x));
        if (approvalIds.length > 0) {
          await tx
            .update(approvals)
            .set({ status: "annule" })
            .where(and(inArray(approvals.id, approvalIds), eq(approvals.status, "en_attente")));
        }
      }
      await recordLeadEvent(tx, {
        leadId: target.leadId,
        type: REPLY_EVENT_TYPE,
        actorType: "agent",
        actorId: "veille",
        data: { ref, messageId: inserted.id, relancesAnnulees: pending.length },
      });
      return true;
    });
    if (recorded) result.reponses += 1;
  }
  return result;
}
