import "server-only";
/**
 * Page de validation d'un devis (/devis/[id]) : chargement et lecture des formulaires.
 * Le droit `approvals:decide` est vérifié par la page et par chaque action avant tout appel.
 */
import { desc, eq, like } from "drizzle-orm";
import { contacts, leads, messages, quotes, users } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { isUuid } from "@/lib/crm/utils";
import { LEAD_STATUS_LABELS, SERVICES, isServiceKey, type LeadStatus } from "@/lib/domain";
import { parseSignedEurosToCents } from "@/lib/pricing/money";
import { maskRecipient } from "@/lib/messaging/sanitize";
import { DEFAULT_COVER_MESSAGE, quotePdfFilename, readQuoteDocument, type QuoteLineInput } from "@/lib/quotes";
import { toQuoteView, type QuoteView } from "./quote-view";

export type EditableLine = { label: string; amountCents: number; code: string | null; quantity: number | null; unitPriceCents: number | null };

export type QuotePageData = {
  quote: QuoteView;
  number: string | null;
  computedHtCents: number | null;
  vatRateBp: number | null;
  lines: EditableLine[];
  validatedBy: string | null;
  validatedAt: Date | null;
  modificationReason: string | null;
  lead: { id: string; firstName: string | null; service: string; city: string | null; status: LeadStatus; statusLabel: string };
  /** Envoi au client : seulement pour un devis numéroté dont le contenu est figé. */
  send: {
    pdfFilename: string;
    recipientMasked: string | null;
    message: string;
    last: { status: string; at: Date; detail: string | null } | null;
  } | null;
};

const LineShape = (value: unknown): EditableLine | null => {
  if (!value || typeof value !== "object") return null;
  const l = value as Record<string, unknown>;
  if (typeof l.label !== "string" || typeof l.amountCents !== "number" || !Number.isInteger(l.amountCents)) return null;
  return {
    label: l.label,
    amountCents: l.amountCents,
    code: typeof l.code === "string" ? l.code : null,
    quantity: typeof l.quantity === "number" ? l.quantity : null,
    unitPriceCents: typeof l.unitPriceCents === "number" ? l.unitPriceCents : null,
  };
};

export async function loadQuotePage(db: DbOrTx, quoteId: string): Promise<QuotePageData | null> {
  if (!isUuid(quoteId)) return null;
  const [row] = await db
    .select({ quote: quotes, lead: leads, firstName: contacts.firstName })
    .from(quotes)
    .innerJoin(leads, eq(leads.id, quotes.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(quotes.id, quoteId))
    .limit(1);
  if (!row) return null;
  let validatedBy: string | null = null;
  if (row.quote.validatedBy) {
    const [u] = await db.select({ fullName: users.fullName, email: users.email }).from(users).where(eq(users.id, row.quote.validatedBy)).limit(1);
    validatedBy = u ? u.fullName?.trim() || u.email : null;
  }
  const lines = (Array.isArray(row.quote.lines) ? row.quote.lines : []).map(LineShape).filter((l): l is EditableLine => l !== null);
  const service = row.lead.service;
  const doc = readQuoteDocument(row.quote);
  let send: QuotePageData["send"] = null;
  if (doc) {
    const [contact] = await db.select({ email: contacts.email }).from(contacts).where(eq(contacts.id, row.lead.contactId)).limit(1);
    const [last] = await db
      .select({ status: messages.status, at: messages.updatedAt, detail: messages.statusDetail })
      .from(messages)
      .where(like(messages.idempotencyKey, `devis:${row.quote.id}:envoi%`))
      .orderBy(desc(messages.createdAt))
      .limit(1);
    send = {
      pdfFilename: quotePdfFilename(doc),
      recipientMasked: contact?.email ? maskRecipient("email", contact.email) : null,
      message: row.quote.coverMessage?.trim() || DEFAULT_COVER_MESSAGE,
      last: last ? { status: last.status, at: last.at, detail: last.detail } : null,
    };
  }
  return {
    send,
    quote: toQuoteView(row.quote),
    number: row.quote.number,
    computedHtCents: row.quote.computedHtCents,
    vatRateBp: row.quote.vatRateBp,
    lines,
    validatedBy,
    validatedAt: row.quote.validatedAt,
    modificationReason: row.quote.modificationReason,
    lead: {
      id: row.lead.id,
      firstName: row.firstName,
      service: service && isServiceKey(service) ? SERVICES[service].label : "Prestation",
      city: row.lead.city,
      status: row.lead.status,
      statusLabel: LEAD_STATUS_LABELS[row.lead.status],
    },
  };
}

export const MAX_FORM_LINES = 40;

/**
 * Lignes saisies dans le formulaire « Modifier » : `ligne_<i>_libelle`, `ligne_<i>_montant`,
 * `ligne_<i>_origine` (index de la ligne du moteur), `ligne_<i>_supprimer`. Une ligne vide est
 * ignorée ; une ligne d'origine dont le montant n'a pas changé garde son détail (quantité × prix).
 */
export function readLinesFromForm(form: FormData, original: readonly EditableLine[]): { lines: QuoteLineInput[] } | { error: string } {
  const lines: QuoteLineInput[] = [];
  for (let i = 0; i < MAX_FORM_LINES; i++) {
    const label = form.get(`ligne_${i}_libelle`);
    const amount = form.get(`ligne_${i}_montant`);
    if (label === null && amount === null) continue;
    if (form.get(`ligne_${i}_supprimer`) === "on") continue;
    const labelText = String(label ?? "").trim();
    const amountText = String(amount ?? "").trim();
    if (!labelText && !amountText) continue;
    const cents = parseSignedEurosToCents(amountText);
    if (cents === null) return { error: `Ligne ${i + 1} : montant illisible (exemple : 12,50).` };
    if (!labelText) return { error: `Ligne ${i + 1} : libellé manquant.` };
    const originText = String(form.get(`ligne_${i}_origine`) ?? "").trim();
    // Ligne ajoutée : origine vide (attention, Number("") vaut 0).
    const originIndex = /^\d{1,3}$/.test(originText) ? Number(originText) : -1;
    const origin = originIndex >= 0 ? original[originIndex] : undefined;
    const unchanged = origin !== undefined && origin.amountCents === cents;
    lines.push({
      label: labelText,
      amountCents: cents,
      code: origin?.code ?? null,
      quantity: unchanged ? origin.quantity : null,
      unitPriceCents: unchanged ? origin.unitPriceCents : null,
    });
  }
  return { lines };
}
