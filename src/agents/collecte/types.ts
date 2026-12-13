import type { Db } from "@/db/types";
import type { LlmClient } from "@/lib/ai";
import type { AgentKey, RejectionReason } from "@/lib/domain";
import type { Geocoder } from "@/lib/geo";
import type { MessagingDeps } from "@/lib/messaging";
import type { TelegramClient, WhatsAppClient } from "@/lib/notify";

/**
 * Types publics de l'agent 1 (collecte et qualification).
 *
 * Toutes les fonctions de l'agent reçoivent leurs dépendances en paramètre (base, client IA,
 * géocodeur, envoi de messages, Telegram, horloge, émission d'événements) : aucune n'ouvre de
 * connexion ni n'appelle le réseau par elle-même. Elles ne renvoient que des identifiants et des
 * statuts, jamais de donnée personnelle (les sorties d'étapes Inngest sont conservées).
 */

/** Clé de l'agent (interrupteur, journal `agent_runs`, auteur des événements, `messages.sent_by`). */
export const COLLECTE_AGENT = "collecte" as const satisfies AgentKey;

/** Auteur des écritures de l'agent dans `lead_events`. */
export const COLLECTE_ACTOR = { actorType: "agent", actorId: COLLECTE_AGENT } as const;

/**
 * Événement à transmettre à l'orchestrateur (Inngest) : uniquement un type, l'identifiant de la
 * demande et un identifiant d'événement DÉTERMINISTE (dédoublonnage côté Inngest).
 * Correspondance avec `src/inngest/client.ts` : `lead_recu` → `leadReceived`,
 * `complement_demande` → `complementRequested`, `lead_qualifie` → `leadQualified`.
 */
export type CollecteEmittedEvent = {
  type: "lead_recu" | "complement_demande" | "lead_qualifie";
  leadId: string;
  id: string;
};

export type CollecteDeps = {
  db: Db;
  llm: LlmClient;
  geocoder: Geocoder;
  messaging: MessagingDeps;
  telegram: TelegramClient;
  /** Alertes internes par WhatsApp (absent dans les tests : Telegram seulement). */
  whatsapp?: WhatsAppClient;
  /** URL publique de l'application (liens du mini-formulaire et des notifications). */
  appUrl: string;
  now: () => Date;
  /** Émet un événement vers l'orchestrateur. Doit être idempotent sur `id`. */
  emit: (event: CollecteEmittedEvent) => Promise<void>;
  /** Optionnel : remontée d'erreur (ex. `captureError` de lib/observability) pour les échecs Telegram. */
  reportError?: (err: unknown, context: Record<string, unknown>) => void;
};

/** Dépendances suffisantes pour prévenir l'équipe (WhatsApp, Telegram) et écrire l'historique. */
export type NotifyingDeps = Pick<CollecteDeps, "db" | "telegram" | "whatsapp" | "appUrl" | "now" | "reportError">;

/** Dépendances de l'envoi d'un message au client. */
export type SendingDeps = NotifyingDeps & Pick<CollecteDeps, "messaging">;

/** Dépendances de l'application d'une décision (statut, messages, événements, notifications). */
export type ApplyDeps = SendingDeps & Pick<CollecteDeps, "emit">;

// ---------------------------------------------------------------------------
// Résultats des étapes (identifiants et statuts uniquement)
// ---------------------------------------------------------------------------

export type ControlResult = { canRun: boolean; reason?: "agent_arrete" | "plafond_ia_atteint" };

export type GeocodeStepStatus = "ok" | "introuvable" | "absent" | "deja_fait";
export type GeocodeStepResult = { status: GeocodeStepStatus };

export type ExtractStepStatus = "ok" | "sortie_invalide" | "agent_arrete" | "plafond_ia_atteint" | "deja_fait";
export type ExtractStepResult = { status: ExtractStepStatus };

export type DecideOutcome = "rejete" | "a_completer" | "qualifie" | "humain" | "inchange";

/**
 * Résultat de la décision appliquée.
 * - `reason` : motif de rejet (`RejectionReason`) pour `rejete` ; précision pour les autres issues
 *   (`intention_autre`, `aucun_canal`, `message_bloque:<motif>`, `extraction_absente`,
 *   `statut_<statut>`, `source_non_entrante`…).
 * - `deferredUntil` (ISO 8601) : un message au client n'a PAS été envoyé (plage horaire des SMS,
 *   envoi déjà en cours) ; rappeler la même fonction à partir de cette date.
 */
export type DecideAndApplyResult = {
  outcome: DecideOutcome;
  reason?: RejectionReason | string;
  deferredUntil?: string;
};

export type ProcessLeadResult = { outcome: string; reason?: string; deferredUntil?: string };

export type ReminderResult = { sent: boolean; reason?: string; deferredUntil?: string };

export type ReevaluateResult = {
  outcome: "qualifie" | "a_completer" | "rejete" | "inchange";
  reason?: string;
  /** Présent si un message au client (accusé de réception, refus hors zone) a été différé. */
  deferredUntil?: string;
};
