/**
 * Historique et notifications de l'agent 2, écrits UNE SEULE FOIS (même principe que l'agent 1 :
 * chaque événement porte une référence `data.ref` ; une étape rejouée la retrouve et n'écrit ni
 * ne notifie une seconde fois).
 */
import { hasLeadEvent } from "@/agents/collecte/journal";
import type { DbOrTx } from "@/db/types";
import { recordLeadEvent } from "@/lib/crm";
import { notifyOwners, type InternalNotification } from "@/lib/notify";
import { DEVIS_ACTOR, type DevisNotifyingDeps } from "./types";

export const DEVIS_EVENT_TYPES = {
  /** Pré-devis calculé par le moteur et enregistré (brouillon). */
  prepare: "devis_prepare",
  /** Descriptif et message rédigés par l'IA, montants contrôlés. */
  redige: "devis_redige",
  /** Rédaction impossible (sortie invalide, agent arrêté, plafond IA) : l'équipe rédige. */
  redactionEchec: "devis_redaction_echec",
  /** Pré-devis placé dans la file « À valider ». */
  soumis: "devis_soumis",
  /** Prestation que le moteur ne chiffre pas encore : une personne fait le devis. */
  nonChiffre: "devis_non_chiffre",
  /** La demande a changé de statut avant la mise en validation : le brouillon reste sur la fiche. */
  nonSoumis: "devis_non_soumis",
  agentBloque: "agent_bloque",
  erreurTraitement: "erreur_traitement",
  /** Même type que l'agent 1 et l'alerte de rappel (« Équipe prévenue »). */
  notificationEquipe: "notification_equipe",
} as const;

/** Écrit l'événement s'il n'existe pas déjà pour cette référence ; `true` s'il vient d'être écrit. */
export async function recordDevisEventOnce(
  db: DbOrTx,
  e: { leadId: string; type: string; ref: string; data?: Record<string, unknown> },
): Promise<boolean> {
  if (await hasLeadEvent(db, e.leadId, e.type, e.ref)) return false;
  await recordLeadEvent(db, { leadId: e.leadId, type: e.type, data: { ...(e.data ?? {}), ref: e.ref }, ...DEVIS_ACTOR });
  return true;
}

/**
 * Prévient les propriétaires (Telegram) une seule fois par référence. Ordre : notification puis
 * marqueur (au moins une fois : un doublon est sans gravité, une alerte perdue l'est).
 * Contenu : prénom, prestation, montant, commune et lien, rien d'autre (CLAUDE.md, règle 9).
 */
export async function notifyOwnersOnceForDevis(
  deps: DevisNotifyingDeps,
  p: { leadId: string; ref: string; notification: InternalNotification },
): Promise<boolean> {
  if (await hasLeadEvent(deps.db, p.leadId, DEVIS_EVENT_TYPES.notificationEquipe, p.ref)) return false;
  const result = await notifyOwners({ db: deps.db, telegram: deps.telegram, whatsapp: deps.whatsapp, appUrl: deps.appUrl, reportError: deps.reportError }, p.notification);
  await recordLeadEvent(deps.db, {
    leadId: p.leadId,
    type: DEVIS_EVENT_TYPES.notificationEquipe,
    data: { ref: p.ref, kind: p.notification.kind, envoyees: result.sent, echecs: result.failed },
    ...DEVIS_ACTOR,
  });
  return true;
}

/** Fiche de la demande, carte « Devis ». */
export function quotePath(leadId: string): string {
  return `/leads/${leadId}#devis`;
}

/** Page de validation d'un devis (Valider, Modifier, Refuser). */
export function quoteReviewPath(quoteId: string): string {
  return `/devis/${quoteId}`;
}
