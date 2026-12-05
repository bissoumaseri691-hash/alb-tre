import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { leads, type Lead } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import {
  ACTOR_TYPES,
  LEAD_STATUSES,
  LEAD_STATUS_LABELS,
  LOSS_REASONS,
  LOSS_REASON_LABELS,
  REJECTION_REASONS,
  REJECTION_REASON_LABELS,
  TERMINAL_LEAD_STATUSES,
  type ActorType,
  type LeadStatus,
  type LossReason,
  type RejectionReason,
} from "@/lib/domain";
import { InvalidTransitionError, LeadNotFoundError } from "./errors";
import { LEAD_EVENT_TYPES, recordLeadEvent } from "./events";
import { isUuid, parseOrThrow, withTransaction } from "./utils";

export { InvalidTransitionError } from "./errors";

/**
 * Cycle de vie d'une demande (SPEC « Statuts d'une demande »).
 *
 * - `rejete` est possible depuis tout statut non terminal, avec un motif obligatoire ;
 * - `perdu` exige un motif de perte ;
 * - `signe`, `perdu`, `rejete` sont terminaux : seule une PERSONNE (actorType `humain`) peut
 *   rouvrir une demande perdue ou rejetée, vers `qualifie` ou `contacte`. `signe` est définitif.
 */
export const ALLOWED_TRANSITIONS: Record<LeadStatus, readonly LeadStatus[]> = {
  nouveau: ["a_completer", "qualifie", "rejete"],
  a_completer: ["qualifie", "rejete"],
  qualifie: ["devis_a_valider", "a_completer", "contacte", "perdu", "rejete"],
  devis_a_valider: ["devis_valide", "qualifie", "perdu", "rejete"],
  devis_valide: ["contacte", "signe", "perdu", "rejete"],
  contacte: ["visite_prevue", "devis_a_valider", "signe", "perdu", "rejete"],
  visite_prevue: ["contacte", "devis_a_valider", "signe", "perdu", "rejete"],
  signe: [],
  perdu: ["qualifie", "contacte"],
  rejete: ["qualifie", "contacte"],
};

export function isTerminalStatus(status: LeadStatus): boolean {
  return TERMINAL_LEAD_STATUSES.includes(status);
}

/** Vrai si `actorType` peut faire passer une demande de `from` à `to`. */
export function canTransition(from: LeadStatus, to: LeadStatus, actorType: ActorType): boolean {
  if (!ALLOWED_TRANSITIONS[from]?.includes(to)) return false;
  // Réouverture d'une demande close : décision humaine uniquement.
  if (isTerminalStatus(from)) return actorType === "humain";
  return true;
}

/** Statuts atteignables depuis `from` pour cet auteur (menus et glisser-déposer du pipeline). */
export function allowedNextStatuses(from: LeadStatus, actorType: ActorType): LeadStatus[] {
  return ALLOWED_TRANSITIONS[from].filter((to) => canTransition(from, to, actorType));
}

/** Explication en français d'un refus de transition. */
export function describeForbiddenTransition(from: LeadStatus, to: LeadStatus, actorType: ActorType): string {
  const fromLabel = LEAD_STATUS_LABELS[from];
  const toLabel = LEAD_STATUS_LABELS[to];
  if (from === "signe") return "Une demande signée est définitive : son statut ne peut plus changer.";
  if (isTerminalStatus(from) && ALLOWED_TRANSITIONS[from].includes(to) && actorType !== "humain") {
    return `Une demande « ${fromLabel} » ne peut être rouverte que par une personne, pas automatiquement.`;
  }
  if (isTerminalStatus(from)) {
    return `Une demande « ${fromLabel} » ne peut être rouverte que vers « ${LEAD_STATUS_LABELS.qualifie} » ou « ${LEAD_STATUS_LABELS.contacte} ».`;
  }
  return `Passage de « ${fromLabel} » à « ${toLabel} » non autorisé.`;
}

const ChangeLeadStatusSchema = z.object({
  leadId: z.string(),
  to: z.enum(LEAD_STATUSES),
  rejectionReason: z.enum(REJECTION_REASONS).optional(),
  lossReason: z.enum(LOSS_REASONS).optional(),
  detail: z.string().max(2000).nullish(),
  actorType: z.enum(ACTOR_TYPES),
  actorId: z.string().max(100).nullish(),
  now: z.date().optional(),
});

export type ChangeLeadStatusParams = {
  leadId: string;
  to: LeadStatus;
  rejectionReason?: RejectionReason;
  lossReason?: LossReason;
  detail?: string | null;
  actorType: ActorType;
  actorId?: string | null;
  /** Horloge injectable (tests) ; par défaut, l'heure courante. */
  now?: Date;
};

const REJECTION_LIST = REJECTION_REASONS.map((r) => REJECTION_REASON_LABELS[r].toLowerCase()).join(", ");
const LOSS_LIST = LOSS_REASONS.map((r) => LOSS_REASON_LABELS[r].toLowerCase()).join(", ");

/**
 * Change le statut d'une demande après vérification de la transition.
 *
 * - La ligne est verrouillée (SELECT … FOR UPDATE) puis mise à jour sous condition du statut
 *   lu : deux changements simultanés ne peuvent pas contourner la validation.
 * - PREMIÈRE entrée en `qualifie` : `qualifiedAt` = maintenant ; une requalification ultérieure
 *   (retour depuis « devis à valider », réouverture…) garde la date d'origine, base de
 *   l'indicateur « délai de qualification ». Entrée dans un statut terminal : `closedAt` =
 *   maintenant ; réouverture : `closedAt` et motifs effacés.
 * - Événement `statut_change` { from, to, rejectionReason, lossReason, detail }.
 * - Idempotent : si la demande est déjà dans le statut demandé, elle est renvoyée telle quelle
 *   (étape Inngest rejouée, carte reposée dans sa colonne).
 */
export async function changeLeadStatus(db: DbOrTx, p: ChangeLeadStatusParams): Promise<Lead> {
  const input = parseOrThrow(ChangeLeadStatusSchema, p, "Changement de statut");
  if (input.to === "rejete" && !input.rejectionReason) {
    throw new InvalidTransitionError(
      `Un motif de rejet est obligatoire pour passer la demande en « ${LEAD_STATUS_LABELS.rejete} » (${REJECTION_LIST}).`,
      null,
      "rejete",
    );
  }
  if (input.to === "perdu" && !input.lossReason) {
    throw new InvalidTransitionError(
      `Un motif de perte est obligatoire pour passer la demande en « ${LEAD_STATUS_LABELS.perdu} » (${LOSS_LIST}).`,
      null,
      "perdu",
    );
  }
  if (!isUuid(input.leadId)) throw new LeadNotFoundError(input.leadId);

  return withTransaction(db, async (tx) => {
    const [current] = await tx.select().from(leads).where(eq(leads.id, input.leadId)).limit(1).for("update");
    if (!current) throw new LeadNotFoundError(input.leadId);
    if (current.status === input.to) return current;

    if (!canTransition(current.status, input.to, input.actorType)) {
      throw new InvalidTransitionError(
        describeForbiddenTransition(current.status, input.to, input.actorType),
        current.status,
        input.to,
      );
    }

    const now = input.now ?? new Date();
    const closing = isTerminalStatus(input.to);
    const rejectionReason = input.to === "rejete" ? (input.rejectionReason ?? null) : null;
    const lossReason = input.to === "perdu" ? (input.lossReason ?? null) : null;
    const detail = input.detail?.trim() ? input.detail.trim() : null;

    const [updated] = await tx
      .update(leads)
      .set({
        status: input.to,
        rejectionReason,
        lossReason,
        // Précision libre réservée au motif de rejet ou de perte.
        statusReasonDetail: input.to === "rejete" || input.to === "perdu" ? detail : null,
        closedAt: closing ? now : null,
        // Date de la PREMIÈRE qualification : jamais réécrite ensuite.
        ...(input.to === "qualifie" && current.qualifiedAt == null ? { qualifiedAt: now } : {}),
      })
      .where(and(eq(leads.id, current.id), eq(leads.status, current.status)))
      .returning();
    if (!updated) {
      // Impossible sous verrou ; garde-fou si la ligne a changé malgré tout.
      throw new InvalidTransitionError("La demande a changé de statut entre-temps : rechargez la fiche.", current.status, input.to);
    }

    await recordLeadEvent(tx, {
      leadId: current.id,
      type: LEAD_EVENT_TYPES.statutChange,
      data: { from: current.status, to: input.to, rejectionReason, lossReason, detail },
      actorType: input.actorType,
      actorId: input.actorId ?? null,
    });
    return updated;
  });
}
