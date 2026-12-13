import "server-only";
import { z } from "zod";
import type { Db } from "@/db/types";
import type { CurrentUser } from "@/lib/auth";
import { isMessageApprovalType } from "@/lib/domain";
import {
  APPROVAL_COMMENT_MAX_LENGTH,
  APPROVAL_CONTENT_MAX_LENGTH,
  APPROVAL_DECISIONS,
  APPROVAL_SUBJECT_MAX_LENGTH,
  ApprovalAlreadyDecidedError,
  ApprovalNotFoundError,
  ApprovalValidationError,
  decideApproval,
  listApprovals,
  type ApprovalListItem,
} from "@/lib/approvals";
import { TEMPLATE_LABELS } from "@/lib/messaging";
import { actionError, actionErrorFromZod, actionOk, type ActionResult } from "./context";
import { formatEuros } from "@/lib/pricing/money";
import { approvalTypeLabel, displayName, formatDate, formatMinutes, messageChannelLabel, serviceLabel, APPROVAL_STATUS_LABELS } from "./format";

// ---------------------------------------------------------------------------
// Lecture
// ---------------------------------------------------------------------------

export type MessagePreview = {
  channel: string;
  channelLabel: string;
  templateLabel: string;
  subject: string | null;
  content: string;
  recipientMasked: string | null;
};

export type ApprovalCard = {
  id: string;
  typeLabel: string;
  summary: string;
  createdAt: Date;
  decidedAt: Date | null;
  status: string;
  statusLabel: string;
  comment: string | null;
  lead: { id: string; name: string; service: string } | null;
  message: MessagePreview | null;
  /** Pré-devis de l'agent 2 (chiffres du moteur) ; se valide depuis la fiche, pas ici. */
  quote: QuotePreview | null;
  /** Proposition de l'agent 4 (couper une pub, variantes de texte). */
  ad: AdPreview | null;
};

export type AdPreview =
  | {
      kind: "couper";
      adName: string;
      campaignName: string | null;
      period: string;
      spend: string;
      crmLeads: number;
      quoted: number;
      signed: number;
      costPerQuote: string;
      threshold: string;
    }
  | {
      kind: "variantes";
      sourceAdName: string;
      period: string;
      variants: Array<{ titre: string; texte: string; description: string | null }>;
      reusablePhotoJobs: number;
      /** Texte modifiable (Modifier) : une variante par bloc. */
      editableText: string;
    };

export type QuotePreview = {
  quoteId: string;
  needsVisit: boolean;
  total: string | null;
  workTime: string | null;
  belowCost: boolean;
  written: boolean;
};

const QuotePreviewSchema = z.object({
  quoteId: z.uuid(),
  resultat: z.enum(["devis", "visite"]),
  totalTtcCents: z.number().int().nullable(),
  vatRateBp: z.number().int().nullable(),
  estimatedMinutes: z.number().int().nullable(),
  agentsCount: z.number().int().nullable(),
  belowCost: z.boolean(),
  redige: z.boolean(),
});

/** Aperçu d'un pré-devis enregistré par l'agent 2 ; null s'il est illisible ou d'un autre type. */
export function quotePreviewOf(item: Pick<ApprovalListItem, "type" | "preview">): QuotePreview | null {
  if (item.type !== "devis") return null;
  const parsed = QuotePreviewSchema.safeParse(item.preview);
  if (!parsed.success) return null;
  const p = parsed.data;
  const visit = p.resultat === "visite" || p.totalTtcCents === null;
  return {
    quoteId: p.quoteId,
    needsVisit: visit,
    total: visit || p.totalTtcCents === null ? null : `${formatEuros(p.totalTtcCents)}${p.vatRateBp === null ? "" : " TTC"}`,
    workTime:
      p.estimatedMinutes === null ? null : `${formatMinutes(p.estimatedMinutes)} · ${(p.agentsCount ?? 1) > 1 ? `${p.agentsCount} personnes` : "1 personne"}`,
    belowCost: p.belowCost,
    written: p.redige,
  };
}

const MessagePreviewSchema = z.object({
  channel: z.string(),
  templateKey: z.string().optional(),
  subject: z.string().nullish(),
  content: z.string(),
  recipientMasked: z.string().nullish(),
});

/** Aperçu enregistré en base (JSON) : validé avant affichage, ignoré s'il est illisible. */
export function messagePreviewOf(item: Pick<ApprovalListItem, "type" | "preview">): MessagePreview | null {
  if (!isMessageApprovalType(item.type)) return null;
  const parsed = MessagePreviewSchema.safeParse(item.preview);
  if (!parsed.success) return null;
  const p = parsed.data;
  return {
    channel: p.channel,
    channelLabel: messageChannelLabel(p.channel),
    templateLabel: (p.templateKey && TEMPLATE_LABELS[p.templateKey as keyof typeof TEMPLATE_LABELS]) || "Message",
    subject: p.subject ?? null,
    content: p.content,
    recipientMasked: p.recipientMasked ?? null,
  };
}

const AdPreviewSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("couper"),
    adId: z.string(),
    adName: z.string().nullish(),
    campaignName: z.string().nullish(),
    from: z.string(),
    to: z.string(),
    spendCents: z.number().int(),
    crmLeads: z.number().int(),
    quoted: z.number().int(),
    signed: z.number().int(),
    costPerQuoteCents: z.number().int().nullable(),
    thresholdCents: z.number().int(),
  }),
  z.object({
    kind: z.literal("variantes"),
    sourceAdName: z.string(),
    from: z.string(),
    to: z.string(),
    variants: z.array(z.object({ titre: z.string(), texte: z.string(), description: z.string().nullish() })),
    reusablePhotoJobs: z.number().int(),
  }),
]);

function period(from: string, to: string): string {
  return `du ${formatDate(from)} au ${formatDate(to)}`;
}

/** Proposition de l'agent 4, validée avant affichage ; null si illisible ou d'un autre type. */
export function adPreviewOf(item: Pick<ApprovalListItem, "type" | "preview">): AdPreview | null {
  if (item.type !== "pub") return null;
  const parsed = AdPreviewSchema.safeParse(item.preview);
  if (!parsed.success) return null;
  const p = parsed.data;
  if (p.kind === "couper") {
    return {
      kind: "couper",
      adName: p.adName ?? `Pub ${p.adId}`,
      campaignName: p.campaignName ?? null,
      period: period(p.from, p.to),
      spend: formatEuros(p.spendCents),
      crmLeads: p.crmLeads,
      quoted: p.quoted,
      signed: p.signed,
      costPerQuote: p.costPerQuoteCents === null ? "aucun devis validé" : formatEuros(p.costPerQuoteCents),
      threshold: formatEuros(p.thresholdCents),
    };
  }
  const variants = p.variants.map((v) => ({ titre: v.titre, texte: v.texte, description: v.description ?? null }));
  return {
    kind: "variantes",
    sourceAdName: p.sourceAdName,
    period: period(p.from, p.to),
    variants,
    reusablePhotoJobs: p.reusablePhotoJobs,
    editableText: variants.map((v, i) => [`Variante ${i + 1}`, `Titre : ${v.titre}`, `Texte : ${v.texte}`, ...(v.description ? [`Description : ${v.description}`] : [])].join("\n")).join("\n\n"),
  };
}

export function toApprovalCard(item: ApprovalListItem): ApprovalCard {
  return {
    id: item.id,
    typeLabel: approvalTypeLabel(item.type),
    summary: item.summary,
    createdAt: item.createdAt,
    decidedAt: item.decidedAt,
    status: item.status,
    statusLabel: APPROVAL_STATUS_LABELS[item.status] ?? item.status,
    comment: item.comment,
    lead: item.leadId
      ? { id: item.leadId, name: displayName({ firstName: item.leadFirstName }, item.leadCompanyName?.trim() || "Sans prénom"), service: serviceLabel(item.leadService) }
      : null,
    message: messagePreviewOf(item),
    quote: quotePreviewOf(item),
    ad: adPreviewOf(item),
  };
}

/** Nombre de décisions récentes affichées sous la file. */
export const APPROVAL_HISTORY_SIZE = 30;

export async function loadApprovalsPage(db: Db): Promise<{ pending: ApprovalCard[]; history: ApprovalCard[] }> {
  const [pending, recent] = await Promise.all([
    listApprovals(db, { status: "en_attente", limit: 200 }),
    listApprovals(db, { limit: 200 }),
  ]);
  const history = recent
    .filter((a) => a.status !== "en_attente")
    .sort((a, b) => (b.decidedAt?.getTime() ?? 0) - (a.decidedAt?.getTime() ?? 0))
    .slice(0, APPROVAL_HISTORY_SIZE);
  return { pending: pending.map(toApprovalCard), history: history.map(toApprovalCard) };
}

// ---------------------------------------------------------------------------
// Décision
// ---------------------------------------------------------------------------

const optionalText = (max: number, label: string) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? v : undefined),
    z.string().max(max, `${label} : ${max} caractères au plus.`).optional(),
  );

export const DecisionFormSchema = z
  .object({
    approvalId: z.uuid({ error: "Validation inconnue." }),
    decision: z.enum(APPROVAL_DECISIONS, { error: "Décision inconnue." }),
    comment: optionalText(APPROVAL_COMMENT_MAX_LENGTH, "Commentaire"),
    editedContent: optionalText(APPROVAL_CONTENT_MAX_LENGTH, "Texte"),
    editedSubject: optionalText(APPROVAL_SUBJECT_MAX_LENGTH, "Objet"),
  })
  .superRefine((v, ctx) => {
    if (v.decision === "refuse" && !v.comment?.trim()) {
      ctx.addIssue({ code: "custom", path: ["comment"], message: "Indiquez pourquoi vous refusez." });
    }
    if (v.decision === "modifie" && !v.editedContent?.trim()) {
      ctx.addIssue({ code: "custom", path: ["editedContent"], message: "Le texte modifié est vide." });
    }
  });

export type DecisionDeps = {
  db: Db;
  /**
   * Lance la suite de la décision (envoi ou blocage du message). Par défaut : événement
   * Inngest ; l'action serveur se rabat sur un traitement direct si Inngest ne répond pas.
   */
  dispatch: (approvalId: string) => Promise<void>;
};

const SUCCESS: Record<(typeof APPROVAL_DECISIONS)[number], string> = {
  valide: "Validé : le message part.",
  modifie: "Modifié et validé : le message part.",
  refuse: "Refusé : rien n'est envoyé.",
};

/**
 * Enregistre la décision (une seule fois, même à deux clics simultanés), puis lance sa suite.
 * L'utilisateur doit avoir le droit `approvals:decide` (vérifié par l'action avant l'appel).
 */
export async function decideAndDispatch(
  deps: DecisionDeps,
  user: Pick<CurrentUser, "id">,
  form: FormData,
): Promise<ActionResult> {
  const parsed = DecisionFormSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  const input = parsed.data;

  try {
    await decideApproval(deps.db, {
      approvalId: input.approvalId,
      decision: input.decision,
      comment: input.comment ?? null,
      editedContent: input.decision === "modifie" ? (input.editedContent ?? null) : null,
      editedSubject: input.decision === "modifie" ? (input.editedSubject ?? null) : null,
      userId: user.id,
    });
  } catch (err) {
    if (err instanceof ApprovalNotFoundError) return actionError("Cette demande de validation n'existe plus.");
    if (err instanceof ApprovalAlreadyDecidedError) return actionError("Déjà tranchée (par vous ou quelqu'un d'autre).");
    if (err instanceof ApprovalValidationError) return actionError(err.message);
    throw err;
  }

  try {
    await deps.dispatch(input.approvalId);
  } catch {
    return actionError(
      "Décision enregistrée, mais l'envoi du message n'a pas pu être lancé. Il faudra le renvoyer depuis la fiche de la demande.",
    );
  }
  return actionOk(SUCCESS[input.decision]);
}
