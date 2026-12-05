/**
 * Fiche lead : règles d'affichage (fonctions pures, testées, importables partout).
 */
import type { Contact, Lead, LeadEvent } from "@/db/schema";
import {
  ACTOR_TYPES,
  INBOUND_SOURCES,
  LEAD_STATUSES,
  LEAD_STATUS_LABELS,
  LOSS_REASON_LABELS,
  QUOTE_FIELDS,
  QUOTE_FIELD_LABELS,
  REJECTION_REASON_LABELS,
  type LeadSource,
  type LeadStatus,
  type QuoteField,
} from "@/lib/domain";
import { LEAD_EVENT_LABELS } from "@/lib/crm/events";

// ---------------------------------------------------------------------------
// Bouton « Appeler »
// ---------------------------------------------------------------------------

export type CallPolicy =
  | { allowed: true; tel: string }
  | { allowed: false; reason: "sans_telephone" | "opposition" | "demarchage" };

/** Explication affichée quand le bouton est masqué. */
export const CALL_BLOCKED_LABELS: Record<Exclude<CallPolicy, { allowed: true }>["reason"], string> = {
  sans_telephone: "Aucun numéro de téléphone connu.",
  opposition: "Cette personne s'est opposée à être contactée : ne pas appeler.",
  demarchage:
    "Particulier qui n'a pas fait de demande : un appel serait du démarchage téléphonique non sollicité, interdit.",
};

/**
 * Peut-on proposer d'appeler ? Garde-fou légal contre le démarchage téléphonique :
 * - jamais si la personne s'est opposée (`opposition_at`) ;
 * - oui si ELLE a fait la demande (source entrante : publicité, site) ;
 * - oui pour un professionnel (prospection B2B autorisée) ;
 * - non pour un particulier venu d'une autre source (veille, import…).
 */
export function callPolicy(
  lead: { source: LeadSource },
  contact: { type: Contact["type"]; phoneE164: string | null; oppositionAt: Date | null },
): CallPolicy {
  if (contact.oppositionAt) return { allowed: false, reason: "opposition" };
  if (!contact.phoneE164) return { allowed: false, reason: "sans_telephone" };
  if (INBOUND_SOURCES.includes(lead.source) || contact.type === "pro") {
    return { allowed: true, tel: `tel:${contact.phoneE164}` };
  }
  return { allowed: false, reason: "demarchage" };
}

// ---------------------------------------------------------------------------
// Champs manquants
// ---------------------------------------------------------------------------

type FieldValues = Pick<
  Lead,
  | "service"
  | "surfaceM2"
  | "rooms"
  | "quantity"
  | "soilingLevel"
  | "desiredDate"
  | "desiredDateText"
  | "floor"
  | "hasElevator"
  | "addressRaw"
  | "postcode"
  | "city"
  | "lat"
>;

/** Vrai si la fiche contient désormais une valeur pour ce champ de chiffrage. */
export function isQuoteFieldFilled(field: QuoteField, lead: FieldValues): boolean {
  switch (field) {
    case "service":
      return Boolean(lead.service);
    case "localisation":
      return lead.lat !== null || Boolean(lead.postcode?.trim()) || Boolean(lead.city?.trim());
    case "surface_m2":
      return lead.surfaceM2 !== null;
    case "quantite":
      return lead.quantity !== null || lead.rooms !== null;
    case "niveau_salissure":
      return lead.soilingLevel !== null;
    case "date_souhaitee":
      return lead.desiredDate !== null || Boolean(lead.desiredDateText?.trim());
    case "etage_ascenseur":
      return lead.floor !== null && (lead.floor <= 0 || lead.hasElevator !== null);
  }
}

/** Champs signalés manquants qui le sont TOUJOURS (une personne a pu les compléter). */
export function stillMissing(lead: FieldValues & { missingFields: readonly string[] }): QuoteField[] {
  return lead.missingFields.filter(
    (field): field is QuoteField => (QUOTE_FIELDS as readonly string[]).includes(field) && !isQuoteFieldFilled(field as QuoteField, lead),
  );
}

export function quoteFieldLabel(field: string): string {
  return QUOTE_FIELD_LABELS[field as QuoteField] ?? field;
}

// ---------------------------------------------------------------------------
// Historique
// ---------------------------------------------------------------------------

export type EventView = {
  id: string;
  label: string;
  detail: string | null;
  actor: string;
  at: Date;
  kind: "note" | "status" | "default";
};

function statusLabel(value: unknown): string {
  return typeof value === "string" && (LEAD_STATUSES as readonly string[]).includes(value)
    ? LEAD_STATUS_LABELS[value as LeadStatus]
    : "?";
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Ligne d'historique lisible : libellé connu (sinon le type brut), détail utile sans donnée
 * technique, auteur (agent, système, ou la personne d'après `people`).
 */
export function describeEvent(event: LeadEvent, people: ReadonlyMap<string, string>): EventView {
  const data = (event.data ?? {}) as Record<string, unknown>;
  let detail: string | null = null;
  let kind: EventView["kind"] = "default";

  if (event.type === "statut_change") {
    kind = "status";
    const reason =
      (asString(data.rejectionReason) && REJECTION_REASON_LABELS[data.rejectionReason as keyof typeof REJECTION_REASON_LABELS]) ||
      (asString(data.lossReason) && LOSS_REASON_LABELS[data.lossReason as keyof typeof LOSS_REASON_LABELS]) ||
      null;
    detail = `${statusLabel(data.from)} → ${statusLabel(data.to)}${reason ? ` (${reason})` : ""}`;
  } else if (event.type === "note_appel") {
    kind = "note";
    detail = asString(data.note);
  } else if (Array.isArray(data.champsManquants) && data.champsManquants.length > 0) {
    detail = `Manque : ${data.champsManquants.map((f) => quoteFieldLabel(String(f))).join(", ")}`;
  } else if (Array.isArray(data.champs) && data.champs.length > 0) {
    detail = `Champs : ${data.champs.map(String).join(", ")}`;
  } else if (asString(data.motif)) {
    detail = `Motif : ${String(data.motif).replace(/_/g, " ")}`;
  }

  let actor = "Système";
  if (event.actorType === "agent") actor = event.actorId === "collecte" ? "Agent 1 (collecte)" : `Agent ${event.actorId ?? ""}`.trim();
  else if (event.actorType === "humain") actor = (event.actorId && people.get(event.actorId)) || "Une personne";
  else if (!(ACTOR_TYPES as readonly string[]).includes(event.actorType)) actor = event.actorType;

  return {
    id: event.id,
    label: LEAD_EVENT_LABELS[event.type] ?? event.type,
    detail,
    actor,
    at: event.createdAt,
    kind,
  };
}

/** Le traitement automatique peut être relancé depuis ces statuts. */
export const RELAUNCHABLE_STATUSES: readonly LeadStatus[] = ["nouveau", "a_completer"];
