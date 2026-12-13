import type { Db } from "@/db/types";
import type { LlmClient } from "@/lib/ai";
import type { AgentKey } from "@/lib/domain";
import type { TelegramClient, WhatsAppClient } from "@/lib/notify";

/** Clé de l'agent 2 (interrupteurs, journal `agent_runs`, auteur des événements). */
export const DEVIS_AGENT = "devis" as const satisfies AgentKey;

/** Auteur des événements et changements de statut écrits par l'agent 2. */
export const DEVIS_ACTOR = { actorType: "agent", actorId: DEVIS_AGENT } as const;

/** Dépendances injectées (construites par les fonctions Inngest, ou par les tests). */
export type DevisDeps = {
  db: Db;
  llm: LlmClient;
  telegram: TelegramClient;
  /** Alertes internes par WhatsApp (absent dans les tests : Telegram seulement). */
  whatsapp?: WhatsAppClient;
  /** URL du tableau de bord (liens des notifications). */
  appUrl: string;
  now: () => Date;
  reportError?: (err: unknown, context: Record<string, unknown>) => void;
};

/** Sous-ensemble suffisant pour prévenir l'équipe. */
export type DevisNotifyingDeps = Pick<DevisDeps, "db" | "telegram" | "whatsapp" | "appUrl" | "now" | "reportError">;

export type DevisControlResult = { canRun: boolean; reason?: "agent_arrete" | "plafond_ia_atteint" };

/**
 * - `cree` : pré-devis calculé et enregistré (brouillon) ;
 * - `existant` : un pré-devis en cours existe déjà (étape rejouée, événement renvoyé) ;
 * - `inchange` : la demande n'est plus « qualifiée » (une personne l'a déplacée) ;
 * - `hors_moteur` : prestation que le moteur ne chiffre pas encore (une personne prend le relais).
 */
export type PrepareStatus = "cree" | "existant" | "inchange" | "hors_moteur";
export type PrepareResult = { status: PrepareStatus; quoteId?: string };

export type RedactionStatus = "ok" | "deja_fait" | "sortie_invalide" | "agent_arrete" | "plafond_ia_atteint";
export type RedactionResult = { status: RedactionStatus };

/**
 * - `soumis` : file « À valider » alimentée, demande en « devis à valider », équipe prévenue ;
 * - `inchange` : la demande a changé de statut entre-temps (le pré-devis reste en brouillon).
 */
export type SubmitStatus = "soumis" | "inchange";
export type SubmitResult = { status: SubmitStatus; approvalId?: string };

export type DevisRunResult = {
  outcome: "soumis" | "bloque" | PrepareStatus | "inchange";
  quoteId?: string;
  redaction?: RedactionStatus;
};
