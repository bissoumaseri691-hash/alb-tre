import { and, count, desc, eq, sql } from "drizzle-orm";
import { leadEvents } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { LEAD_EVENT_TYPES, recordLeadEvent } from "@/lib/crm";
import type { ActorType } from "@/lib/domain";
import { notifyOwners, type InternalNotification } from "@/lib/notify";
import { COLLECTE_ACTOR, type CollecteEmittedEvent, type NotifyingDeps } from "./types";

/**
 * Historique et notifications de l'agent 1, écrits UNE SEULE FOIS.
 *
 * Une étape peut être rejouée (reprise Inngest après une erreur, webhook rejoué, filet de
 * sécurité) : chaque événement d'historique et chaque notification Telegram porte donc une
 * référence (`data.ref`) qui sert de marqueur. Rejouée, l'étape retrouve le marqueur et n'écrit
 * ni ne notifie une seconde fois.
 */

/** Types d'événements écrits par l'agent dans `lead_events` (libellés : LEAD_EVENT_LABELS de lib/crm). */
export const COLLECTE_EVENT_TYPES = {
  extrait: LEAD_EVENT_TYPES.extrait,
  complementDemande: LEAD_EVENT_TYPES.complementDemande,
  complementRelance: LEAD_EVENT_TYPES.complementRelance,
  complementRecu: LEAD_EVENT_TYPES.complementRecu,
  /** La demande n'est pas une demande de devis (question, réclamation…) : un humain la traite. */
  interventionHumaineRequise: "intervention_humaine_requise",
  /** Écrit sur la demande D'ORIGINE quand le même client redépose une demande. */
  demandeEnDouble: "demande_en_double",
  /** Aucun message de complément n'a pu partir (aucun canal, consentement absent…) : appeler. */
  complementImpossible: "complement_impossible",
  /** Le client a répondu au mini-formulaire mais il manque encore des informations. */
  complementIncomplet: "complement_incomplet",
  /** Un message n'est pas parti (opposition, consentement absent, aucun canal…). */
  messageBloque: "message_bloque",
  /** Envoi reporté (plage horaire des SMS, envoi déjà en cours). */
  envoiDiffere: "envoi_differe",
  sortieIaInvalide: "sortie_ia_invalide",
  /** Agent arrêté ou plafond IA atteint : la demande reste « nouveau ». */
  agentBloque: "agent_bloque",
  geocodageIntrouvable: "geocodage_introuvable",
  erreurTraitement: "erreur_traitement",
  alerteNonTraite: "alerte_non_traite",
  /** Marqueur du filet de sécurité : la demande a été renvoyée une fois dans le circuit. */
  retraitement: "retraitement",
  /** Marqueur d'une notification interne (Telegram) envoyée à l'équipe. */
  notificationEquipe: "notification_equipe",
} as const;

export type CollecteEventType = (typeof COLLECTE_EVENT_TYPES)[keyof typeof COLLECTE_EVENT_TYPES];

/** Identifiant d'événement déterministe (dédoublonné par Inngest) : `<type>-<leadId>`. */
export function collecteEventId(type: CollecteEmittedEvent["type"], leadId: string): string {
  switch (type) {
    case "lead_recu":
      return `lead-recu-${leadId}`;
    case "complement_demande":
      return `complement-demande-${leadId}`;
    case "lead_qualifie":
      return `lead-qualifie-${leadId}`;
  }
}

export function collecteEvent(type: CollecteEmittedEvent["type"], leadId: string): CollecteEmittedEvent {
  return { type, leadId, id: collecteEventId(type, leadId) };
}

/** Chemin de la fiche d'une demande dans le tableau de bord. */
export function leadPath(leadId: string): string {
  return `/leads/${leadId}`;
}

/** Chemin de la file de validation. */
export const APPROVALS_PATH = "/a-valider";

/** Chemin de l'écran des agents (erreur sans demande associée). */
export const AGENTS_PATH = "/agents";

function refCondition(ref: string | undefined) {
  return ref === undefined ? undefined : sql`${leadEvents.data}->>'ref' = ${ref}`;
}

/** Vrai si la demande porte déjà un événement de ce type (et de cette référence, si elle est donnée). */
export async function hasLeadEvent(db: DbOrTx, leadId: string, type: string, ref?: string): Promise<boolean> {
  const rows = await db
    .select({ id: leadEvents.id })
    .from(leadEvents)
    .where(and(eq(leadEvents.leadId, leadId), eq(leadEvents.type, type), refCondition(ref)))
    .limit(1);
  return rows.length > 0;
}

/** Nombre d'événements d'un type dont `data.<key>` vaut `value`. */
export async function countLeadEvents(
  db: DbOrTx,
  leadId: string,
  type: string,
  where: { key: string; value: string },
): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(leadEvents)
    .where(
      and(eq(leadEvents.leadId, leadId), eq(leadEvents.type, type), sql`${leadEvents.data}->>${where.key} = ${where.value}`),
    );
  return row?.n ?? 0;
}

/** Dernier événement d'un type donné pour la demande (le plus récent), ou null. */
export async function lastLeadEvent(db: DbOrTx, leadId: string, type: string) {
  const rows = await db
    .select()
    .from(leadEvents)
    .where(and(eq(leadEvents.leadId, leadId), eq(leadEvents.type, type)))
    .orderBy(desc(leadEvents.createdAt), desc(leadEvents.id))
    .limit(1);
  return rows[0] ?? null;
}

export type OnceEvent = {
  leadId: string;
  type: string;
  /** Référence du marqueur : un seul événement par (demande, type, référence). */
  ref: string;
  data?: Record<string, unknown>;
  actorType?: ActorType;
  actorId?: string | null;
};

/**
 * Écrit l'événement s'il n'existe pas déjà pour cette référence. Renvoie `true` s'il vient
 * d'être écrit, `false` s'il existait (étape rejouée).
 */
export async function recordLeadEventOnce(db: DbOrTx, e: OnceEvent): Promise<boolean> {
  if (await hasLeadEvent(db, e.leadId, e.type, e.ref)) return false;
  await recordLeadEvent(db, {
    leadId: e.leadId,
    type: e.type,
    data: { ...(e.data ?? {}), ref: e.ref },
    actorType: e.actorType ?? COLLECTE_ACTOR.actorType,
    actorId: e.actorId === undefined ? COLLECTE_ACTOR.actorId : e.actorId,
  });
  return true;
}

/**
 * Prévient les propriétaires (Telegram) une seule fois par référence.
 *
 * Ordre : notification, PUIS marqueur. Si l'étape est interrompue entre les deux, la reprise
 * renvoie la notification (au moins une fois) : un doublon Telegram est sans gravité, une alerte
 * perdue ne l'est pas. `notifyOwners` ne lève jamais d'erreur (échecs comptés et journalisés).
 *
 * Règle Telegram : la notification ne contient que le prénom, le service, le montant et le lien.
 */
export async function notifyOwnersOnce(
  deps: NotifyingDeps,
  p: { leadId: string; ref: string; notification: InternalNotification },
): Promise<boolean> {
  if (await hasLeadEvent(deps.db, p.leadId, COLLECTE_EVENT_TYPES.notificationEquipe, p.ref)) return false;
  const result = await notifyOwners(
    { db: deps.db, telegram: deps.telegram, whatsapp: deps.whatsapp, appUrl: deps.appUrl, reportError: deps.reportError },
    p.notification,
  );
  await recordLeadEvent(deps.db, {
    leadId: p.leadId,
    type: COLLECTE_EVENT_TYPES.notificationEquipe,
    data: { ref: p.ref, kind: p.notification.kind, envoyees: result.sent, echecs: result.failed },
    ...COLLECTE_ACTOR,
  });
  return true;
}
