import type { Db } from "@/db/types";
import type { AgentKey } from "@/lib/domain";
import type { MessagingDeps } from "@/lib/messaging";
import type { TelegramClient, WhatsAppClient } from "@/lib/notify";

/** Clé de l'agent 3 (interrupteurs, journal, auteur des événements). Désactivé par défaut. */
export const RELANCES_AGENT = "relances" as const satisfies AgentKey;
export const RELANCES_ACTOR = { actorType: "agent", actorId: RELANCES_AGENT } as const;

export type RelancesDeps = {
  db: Db;
  messaging: MessagingDeps;
  telegram: TelegramClient;
  /** Alertes internes par WhatsApp (absent dans les tests : Telegram seulement). */
  whatsapp?: WhatsAppClient;
  appUrl: string;
  now: () => Date;
  reportError?: (err: unknown, context: Record<string, unknown>) => void;
};

/**
 * - `fait` : une étape a été traitée (relance envoyée, simulée ou en attente de validation ; appel
 *   final signalé ; demande close) ;
 * - `rien_a_faire` : aucune étape due, ou déjà faite ;
 * - `differe` : SMS hors plage horaire, nouvel essai à la prochaine vérification ;
 * - `arrete` : relances arrêtées (statut changé, appel, réponse, opposition, blocage) ;
 * - `termine` : toutes les étapes sont passées ;
 * - `agent_arrete` : agent 3 éteint ou plafond IA atteint : rien n'est fait.
 */
/** `rendez_vous_prevu` : le client a un rendez-vous à venir dans l'agenda, rien n'est envoyé. */
export type FollowUpStatus = "fait" | "rien_a_faire" | "differe" | "arrete" | "termine" | "agent_arrete" | "pas_envoye" | "rendez_vous_prevu";
export type FollowUpResult = { status: FollowUpStatus; stage?: string; reason?: string };
