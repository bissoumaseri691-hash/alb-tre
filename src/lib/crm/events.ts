import { sql } from "drizzle-orm";
import { leadEvents } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import type { ActorType } from "@/lib/domain";

/**
 * Historique horodaté d'une demande (`lead_events`).
 * La base est la source de vérité : on écrit l'événement, puis on émet l'événement Inngest.
 */

/** Types d'événements connus (la colonne reste un texte libre pour les agents à venir). */
export const LEAD_EVENT_TYPES = {
  recu: "recu",
  statutChange: "statut_change",
  ficheModifiee: "fiche_modifiee",
  noteAppel: "note_appel",
  geocode: "geocode",
  extrait: "extrait",
  complementDemande: "complement_demande",
  complementRelance: "complement_relance",
  complementRecu: "complement_recu",
  saisieManuelle: "saisie_manuelle",
} as const;

/** Libellés français pour l'historique de la fiche lead. */
export const LEAD_EVENT_LABELS: Record<string, string> = {
  recu: "Demande reçue",
  statut_change: "Changement de statut",
  fiche_modifiee: "Fiche modifiée",
  note_appel: "Note d'appel",
  geocode: "Adresse localisée",
  extrait: "Informations extraites",
  complement_demande: "Complément demandé",
  complement_relance: "Relance du complément",
  complement_recu: "Complément reçu",
  saisie_manuelle: "Demande saisie à la main",
  remuneration_acquise: "Rémunération de l'assistante acquise",
  // Agent 1 (src/agents/collecte/journal.ts)
  intervention_humaine_requise: "À traiter par une personne",
  demande_en_double: "Nouvelle demande du même client",
  complement_impossible: "Complément impossible à demander",
  complement_incomplet: "Complément reçu mais incomplet",
  message_bloque: "Message non envoyé",
  email_prospection_prepare: "Email de prospection préparé (à valider)",
  email_prospection_relance: "Relance de prospection préparée (à valider)",
  reponse_prospection: "Réponse du prospect reçue (relances arrêtées)",
  reponse_automatique_prospection: "Réponse automatique du prospect (absence)",
  email_prospection_non_distribue: "Email de prospection non distribué (adresse refusée)",
  envoi_differe: "Envoi reporté",
  sortie_ia_invalide: "Sortie IA invalide",
  agent_bloque: "Agent arrêté ou plafond IA atteint",
  geocodage_introuvable: "Adresse introuvable",
  erreur_traitement: "Erreur de traitement",
  alerte_non_traite: "Alerte : demande non traitée",
  retraitement: "Renvoyée dans le circuit automatique",
  notification_equipe: "Équipe prévenue",
  // Agent 2 (src/agents/devis/journal.ts)
  devis_prepare: "Pré-devis calculé",
  devis_redige: "Pré-devis rédigé",
  devis_redaction_echec: "Pré-devis sans texte (à rédiger par l'équipe)",
  devis_soumis: "Pré-devis à valider",
  devis_non_chiffre: "Pré-devis non calculé (à faire par l'équipe)",
  devis_non_soumis: "Pré-devis gardé en brouillon",
  // Décisions sur le devis (src/lib/quotes/decide.ts)
  devis_valide: "Devis validé",
  devis_modifie: "Devis modifié et validé",
  devis_refuse: "Pré-devis refusé",
  // Envoi et relances (src/lib/quotes/send.ts, src/agents/relances)
  devis_envoye: "Devis envoyé au client",
  devis_envoi_simule: "Envoi du devis simulé (rien n'est parti)",
  devis_envoi_bloque: "Envoi du devis bloqué",
  relance_devis: "Relance du devis",
  relances_arretees: "Relances arrêtées",
  dernier_appel: "Dernier appel à passer",
  // Interventions (src/lib/jobs)
  intervention_planifiee: "Intervention planifiée",
  intervention_terminee: "Intervention terminée",
  intervention_annulee: "Intervention annulée",
  // Agenda (src/lib/agenda)
  rdv_planifie: "Rendez-vous noté",
  rdv_modifie: "Rendez-vous déplacé ou modifié",
  rdv_annule: "Rendez-vous annulé",
  avis_demande: "Demande d'avis Google",
  avis_arretees: "Demandes d'avis arrêtées",
};

export type RecordLeadEventInput = {
  leadId: string;
  type: string;
  data?: Record<string, unknown>;
  actorType: ActorType;
  /** Clé d'agent (`collecte`…) ou id utilisateur. */
  actorId?: string | null;
};

export async function recordLeadEvent(db: DbOrTx, e: RecordLeadEventInput): Promise<void> {
  const type = e.type.trim();
  if (!type) throw new Error("Type d'événement manquant.");
  await db.insert(leadEvents).values({
    leadId: e.leadId,
    type,
    data: e.data ?? {},
    actorType: e.actorType,
    actorId: e.actorId ?? null,
    // Horodatage strictement croissant par demande : clock_timestamp() (et non now(), figé pour
    // toute la transaction), et au moins 1 µs après le dernier événement de la demande. Plusieurs
    // événements écrits dans la même transaction gardent ainsi leur ordre dans l'historique.
    createdAt: sql`greatest(
      clock_timestamp(),
      (select max(le.created_at) from lead_events le where le.lead_id = ${e.leadId}::uuid) + interval '1 microsecond'
    )`,
  });
}
