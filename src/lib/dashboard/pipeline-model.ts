/**
 * Pipeline : vocabulaire partagé par le serveur et le tableau Kanban (fonctions pures, sans
 * dépendance serveur : importable par un composant client).
 */
import { z } from "zod";
import {
  LEAD_SOURCES,
  LEAD_STATUSES,
  LOSS_REASONS,
  LOSS_REASON_LABELS,
  REJECTION_REASONS,
  REJECTION_REASON_LABELS,
  SEGMENTS,
  type LeadStatus,
} from "@/lib/domain";

/** Colonnes du tableau, dans l'ordre de la SPEC. */
export const PIPELINE_OPEN_STATUSES: readonly LeadStatus[] = LEAD_STATUSES.filter(
  (s) => s !== "perdu" && s !== "rejete",
);

/** Demandes closes sans suite : repliées sous le tableau. */
export const PIPELINE_CLOSED_STATUSES: readonly LeadStatus[] = ["perdu", "rejete"];

/** Carte du pipeline : données minimales, déjà mises en forme par le serveur. */
export type PipelineCard = {
  id: string;
  status: LeadStatus;
  firstName: string;
  service: string;
  city: string | null;
  distance: string | null;
  age: string;
  receivedAt: string;
  source: string;
  missingCount: number;
  assignee: { initials: string; name: string } | null;
  /** Statuts vers lesquels l'utilisateur peut déplacer la carte (vide = lecture seule). */
  targets: LeadStatus[];
};

export type ReasonKind = "rejection" | "loss";

/** Motif obligatoire pour atteindre ce statut. */
export function reasonKindFor(to: LeadStatus): ReasonKind | null {
  if (to === "rejete") return "rejection";
  if (to === "perdu") return "loss";
  return null;
}

export type ReasonOption = { value: string; label: string };

export const REJECTION_OPTIONS: readonly ReasonOption[] = REJECTION_REASONS.map((value) => ({
  value,
  label: REJECTION_REASON_LABELS[value],
}));

export const LOSS_OPTIONS: readonly ReasonOption[] = LOSS_REASONS.map((value) => ({
  value,
  label: LOSS_REASON_LABELS[value],
}));

/** Déplacement demandé (glisser-déposer ou menu de la carte). */
export type CardMove = { leadId: string; to: LeadStatus };

/** Carte déplacée (affichage immédiat, avant la réponse du serveur). */
export function applyMove(cards: readonly PipelineCard[], move: CardMove): PipelineCard[] {
  return cards.map((card) => (card.id === move.leadId ? { ...card, status: move.to, targets: [] } : card));
}

export function groupByStatus(cards: readonly PipelineCard[]): Record<LeadStatus, PipelineCard[]> {
  const groups = Object.fromEntries(LEAD_STATUSES.map((s) => [s, [] as PipelineCard[]])) as Record<
    LeadStatus,
    PipelineCard[]
  >;
  for (const card of cards) groups[card.status].push(card);
  return groups;
}

// ---------------------------------------------------------------------------
// Filtres (paramètres d'URL)
// ---------------------------------------------------------------------------

export type PipelineSearch = {
  source?: (typeof LEAD_SOURCES)[number];
  segment?: (typeof SEGMENTS)[number];
  assignee?: string;
  q?: string;
};

const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => {
    const value = first(v);
    return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
  }, schema.optional().catch(undefined));

const PipelineSearchSchema = z.object({
  source: optional(z.enum(LEAD_SOURCES)),
  segment: optional(z.enum(SEGMENTS)),
  assignee: optional(z.uuid()),
  q: optional(z.string().max(100)),
});

/** Filtres lus dans l'URL ; une valeur invalide est ignorée (jamais d'erreur). */
export function parsePipelineSearch(params: Record<string, string | string[] | undefined>): PipelineSearch {
  const parsed = PipelineSearchSchema.parse(params);
  return Object.fromEntries(Object.entries(parsed).filter(([, v]) => v !== undefined)) as PipelineSearch;
}
