/**
 * Envoi d'un devis au client (SPEC : « Le PDF part au client pendant ou après l'appel, jamais
 * avant la validation »).
 *
 * - Verrou : seul un devis VALIDÉ (ou déjà envoyé) et numéroté peut partir ; sinon refus, rien
 *   n'est écrit ni envoyé (testé).
 * - L'email passe par lib/messaging (opposition, consentement, simulation, idempotence, mention
 *   « Assistant automatique de … », pied de page) avec le modèle `devis_envoi`. Si ce modèle n'est
 *   pas pré-approuvé, le clic « Envoyer au client » de la page du devis, contenu affiché, vaut
 *   validation humaine : elle est enregistrée dans la file « À valider » au nom de la personne.
 * - Le PDF est joint à chaque essai, recalculé à partir du contenu figé du devis
 *   (`createQuoteAttachmentResolver`), jamais stocké dans `messages`.
 */
import { and, desc, eq, like } from "drizzle-orm";
import { contacts, leads, messages, quotes } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { ApprovalAlreadyDecidedError, decideApproval } from "@/lib/approvals";
import { recordLeadEvent } from "@/lib/crm";
import { isUuid } from "@/lib/crm/utils";
import type { EmailAttachment, MessagingDeps } from "@/lib/messaging";
import { sanitizeFirstName } from "@/lib/messaging/sanitize";
import { sendApprovedMessage, sendTemplatedMessage } from "@/lib/messaging/send";
import { contractPdfFilename, readContractDocument } from "./contract";
import { renderContractPdf } from "./contract-pdf";
import { QuoteDecisionError, QuoteNotFoundError } from "./decide";
import { readQuoteDocument } from "./document";
import { quotePdfFilename, renderQuotePdf } from "./pdf";

export const QUOTE_SEND_TEMPLATE = "devis_envoi";

/** Message d'accompagnement par défaut quand aucun n'a été rédigé ni saisi. */
export const DEFAULT_COVER_MESSAGE = "Nous vous remercions de votre demande et vous prions de trouver ci-joint notre devis.";

const SEND_KEY = /^devis:([0-9a-f-]{36}):envoi(?::(\d+))?$/i;

/** Clé d'idempotence de l'envoi d'un devis : `devis:<id>:envoi` puis `:2`, `:3`… après une simulation ou un blocage. */
export function quoteSendKey(quoteId: string, attempt = 1): string {
  return attempt <= 1 ? `devis:${quoteId}:envoi` : `devis:${quoteId}:envoi:${attempt}`;
}

export function quoteIdFromSendKey(key: string | null | undefined): string | null {
  const m = key ? SEND_KEY.exec(key) : null;
  return m ? m[1] : null;
}

export const QUOTE_SEND_EVENTS = { envoye: "devis_envoye", simule: "devis_envoi_simule", bloque: "devis_envoi_bloque" } as const;

export type SendQuoteResult =
  | { status: "envoye" | "simule"; messageId: string }
  | { status: "bloque"; messageId: string; detail: string }
  | { status: "sans_email" };

/** PDF du devis (octets et nom de fichier) ; null si le devis n'a pas de contenu figé. */
export async function quotePdf(db: DbOrTx, quoteId: string): Promise<{ filename: string; bytes: Uint8Array } | null> {
  if (!isUuid(quoteId)) return null;
  const [quote] = await db.select({ inputs: quotes.inputs }).from(quotes).where(eq(quotes.id, quoteId)).limit(1);
  const doc = quote ? readQuoteDocument(quote) : null;
  if (!doc) return null;
  return { filename: quotePdfFilename(doc), bytes: await renderQuotePdf(doc) };
}

/** PDF du contrat d'entretien d'un devis validé à passages réguliers ; null s'il n'y en a pas. */
export async function contractPdf(db: DbOrTx, quoteId: string): Promise<{ filename: string; bytes: Uint8Array } | null> {
  if (!isUuid(quoteId)) return null;
  const [quote] = await db.select({ inputs: quotes.inputs }).from(quotes).where(eq(quotes.id, quoteId)).limit(1);
  const doc = quote ? readContractDocument(quote) : null;
  if (!doc) return null;
  return { filename: contractPdfFilename(doc), bytes: await renderContractPdf(doc) };
}

/** Pièces jointes des emails d'envoi de devis (à brancher dans `MessagingDeps.attachmentsFor`). */
export function createQuoteAttachmentResolver(db: DbOrTx): (row: { templateKey: string | null; idempotencyKey: string | null }) => Promise<EmailAttachment[]> {
  return async (row) => {
    if (row.templateKey !== QUOTE_SEND_TEMPLATE) return [];
    const quoteId = quoteIdFromSendKey(row.idempotencyKey);
    // Un email de devis sans son PDF ne doit jamais partir : erreur (le message passe en échec, rejouable).
    const pdf = quoteId ? await quotePdf(db, quoteId) : null;
    if (!pdf) throw new Error("PDF du devis introuvable : email non envoyé.");
    return [{ filename: pdf.filename, content: pdf.bytes, contentType: "application/pdf" }];
  };
}

/** Clé à utiliser : on reprend le dernier envoi (idempotence), sauf s'il a été simulé ou bloqué. */
async function nextSendKey(db: DbOrTx, quoteId: string): Promise<string> {
  const [last] = await db
    .select({ key: messages.idempotencyKey, status: messages.status })
    .from(messages)
    .where(like(messages.idempotencyKey, `devis:${quoteId}:envoi%`))
    .orderBy(desc(messages.createdAt))
    .limit(1);
  if (!last?.key) return quoteSendKey(quoteId);
  if (last.status !== "simule" && last.status !== "bloque") return last.key;
  const attempt = Number(SEND_KEY.exec(last.key)?.[2] ?? "1");
  return quoteSendKey(quoteId, attempt + 1);
}

export async function sendQuoteToClient(deps: MessagingDeps, p: { quoteId: string; userId: string }): Promise<SendQuoteResult> {
  const { db } = deps;
  if (!isUuid(p.quoteId)) throw new QuoteNotFoundError(p.quoteId);
  const [row] = await db
    .select({ quote: quotes, lead: leads, contact: contacts })
    .from(quotes)
    .innerJoin(leads, eq(leads.id, quotes.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(quotes.id, p.quoteId))
    .limit(1);
  if (!row) throw new QuoteNotFoundError(p.quoteId);
  const { quote, lead, contact } = row;

  // Verrou de la SPEC : jamais avant la validation humaine.
  if (quote.status !== "valide" && quote.status !== "envoye") {
    throw new QuoteDecisionError("Ce devis n'est pas validé : il ne peut pas être envoyé au client.");
  }
  const doc = readQuoteDocument(quote);
  if (!doc || !quote.number) {
    throw new QuoteDecisionError("Ce devis n'a pas de PDF à envoyer (visite à proposer, ou devis validé avant l'envoi des PDF).");
  }
  if (!contact.email) return { status: "sans_email" };

  const outcome = await sendTemplatedMessage(deps, {
    sentBy: p.userId,
    agent: null,
    leadId: lead.id,
    contactId: contact.id,
    templateKey: QUOTE_SEND_TEMPLATE,
    channel: "email",
    variables: {
      prenom: sanitizeFirstName(contact.firstName) ?? "",
      numero_devis: doc.numero,
      message_devis: quote.coverMessage?.trim() || DEFAULT_COVER_MESSAGE,
    },
    idempotencyKey: await nextSendKey(db, quote.id),
    purpose: "reponse_demande",
  });

  let final = outcome;
  if (outcome.status === "en_attente_validation" && outcome.approvalId) {
    // Modèle non pré-approuvé : le clic sur « Envoyer au client » est la décision humaine.
    try {
      await decideApproval(db, {
        approvalId: outcome.approvalId,
        decision: "valide",
        comment: `Validé à l'envoi du devis ${doc.numero} (page du devis).`,
        userId: p.userId,
      });
    } catch (err) {
      if (!(err instanceof ApprovalAlreadyDecidedError)) throw err;
    }
    final = await sendApprovedMessage(deps, { messageId: outcome.messageId, approverId: p.userId });
  }

  const now = deps.now();
  if (final.status === "envoye") {
    await db.transaction(async (tx) => {
      await tx.update(quotes).set({ status: "envoye", updatedAt: now }).where(and(eq(quotes.id, quote.id), eq(quotes.status, "valide")));
      await recordLeadEvent(tx, {
        leadId: lead.id,
        type: QUOTE_SEND_EVENTS.envoye,
        data: { quoteId: quote.id, numero: doc.numero, messageId: final.messageId },
        actorType: "humain",
        actorId: p.userId,
      });
    });
    return { status: "envoye", messageId: final.messageId };
  }
  if (final.status === "simule") {
    await recordLeadEvent(db, {
      leadId: lead.id,
      type: QUOTE_SEND_EVENTS.simule,
      data: { quoteId: quote.id, numero: doc.numero, messageId: final.messageId },
      actorType: "humain",
      actorId: p.userId,
    });
    return { status: "simule", messageId: final.messageId };
  }
  const detail = final.detail ?? final.status;
  await recordLeadEvent(db, {
    leadId: lead.id,
    type: QUOTE_SEND_EVENTS.bloque,
    data: { quoteId: quote.id, numero: doc.numero, messageId: final.messageId, motif: detail },
    actorType: "humain",
    actorId: p.userId,
  });
  return { status: "bloque", messageId: final.messageId, detail };
}
