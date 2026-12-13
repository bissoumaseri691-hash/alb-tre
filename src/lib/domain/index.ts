/**
 * Vocabulaire métier partagé (source unique des valeurs d'énumération).
 * Le schéma de base, les validations Zod et l'interface s'appuient sur ces constantes.
 *
 * Ce fichier ne contient AUCUNE valeur propre à l'entreprise (nom, prix, zone, textes) :
 * celles-ci sont des réglages en base (voir src/lib/settings).
 */

export const CONTACT_TYPES = ["particulier", "pro"] as const;
export type ContactType = (typeof CONTACT_TYPES)[number];

export const LEAD_SOURCES = [
  "meta_lead_ads",
  "site",
  "veille_bodacc",
  "veille_boamp",
  "copro",
  "partenaire",
  "autre",
  /** Saisie à la main : la personne a elle-même demandé un devis (appel, email, recommandation…). */
  "direct",
  /** Veille B2B : syndics professionnels du registre national des copropriétés (Anah). */
  "veille_rnic",
  /** Veille B2B : commerces et cabinets déjà installés dans la zone (répertoire Sirene, annuaire des entreprises). */
  "veille_sirene",
] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

/**
 * Sources entrantes : la personne a ELLE-MÊME fait la demande. Base légale de l'appel et de la
 * réponse à la demande (pas de démarchage). Un particulier venu d'une autre source (veille,
 * partenaire, copropriété…) ne peut pas être appelé.
 */
export const INBOUND_SOURCES: readonly LeadSource[] = ["meta_lead_ads", "site", "direct"];

/**
 * Sources traitées automatiquement par l'agent 1 (formulaires Meta et du site). Une demande
 * saisie à la main (`direct`, `partenaire`, `copro`, `autre`) est suivie par une personne :
 * l'agent ne la traite pas et ne lui envoie aucun message.
 */
export const COLLECTE_SOURCES: readonly LeadSource[] = ["meta_lead_ads", "site"];

/**
 * Prospects de la veille B2B (agent 5) : tant qu'ils sont « nouveaux », ils vivent dans l'écran
 * Veille, pas dans le pipeline ni dans le récapitulatif des demandes de clients.
 */
export const VEILLE_SOURCES: readonly LeadSource[] = ["veille_bodacc", "veille_boamp", "veille_rnic", "veille_sirene"];

/** Sources proposées pour une demande saisie à la main dans le tableau de bord. */
export const MANUAL_LEAD_SOURCES = ["direct", "partenaire", "copro", "autre"] as const satisfies readonly LeadSource[];
export type ManualLeadSource = (typeof MANUAL_LEAD_SOURCES)[number];

/** Statuts d'une demande, dans l'ordre du pipeline (SPEC « Statuts d'une demande »). */
export const LEAD_STATUSES = [
  "nouveau",
  "a_completer",
  "qualifie",
  "devis_a_valider",
  "devis_valide",
  "contacte",
  "visite_prevue",
  "signe",
  "perdu",
  "rejete",
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const TERMINAL_LEAD_STATUSES: readonly LeadStatus[] = ["signe", "perdu", "rejete"];

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  nouveau: "Nouveau",
  a_completer: "À compléter",
  qualifie: "Qualifié",
  devis_a_valider: "Devis à valider",
  devis_valide: "Devis validé",
  contacte: "Contacté",
  visite_prevue: "Visite prévue",
  signe: "Signé",
  perdu: "Perdu",
  rejete: "Rejeté",
};

/** Motifs de rejet (possible à tout moment). */
export const REJECTION_REASONS = [
  "hors_zone",
  "hors_service",
  "candidature",
  "demarchage",
  "spam",
  "doublon",
] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

export const REJECTION_REASON_LABELS: Record<RejectionReason, string> = {
  hors_zone: "Hors zone",
  hors_service: "Hors service",
  candidature: "Candidature d'emploi",
  demarchage: "Démarchage reçu",
  spam: "Spam",
  doublon: "Doublon",
};

/** Motifs de perte (obligatoire si statut `perdu`). */
export const LOSS_REASONS = ["prix", "delai", "injoignable", "concurrent", "sans_reponse", "autre"] as const;
export type LossReason = (typeof LOSS_REASONS)[number];

export const LOSS_REASON_LABELS: Record<LossReason, string> = {
  prix: "Prix",
  delai: "Délai",
  injoignable: "Injoignable",
  concurrent: "Concurrent",
  sans_reponse: "Sans réponse",
  autre: "Autre",
};

export const SEGMENTS = ["particulier", "fin_de_chantier", "copropriete", "bureaux_commerces"] as const;
export type Segment = (typeof SEGMENTS)[number];

export const SOILING_LEVELS = ["leger", "standard", "tres_sale"] as const;
export type SoilingLevel = (typeof SOILING_LEVELS)[number];

export const SOILING_LEVEL_LABELS: Record<SoilingLevel, string> = {
  leger: "Léger",
  standard: "Standard",
  tres_sale: "Très sale",
};

/** Champs de la fiche qui peuvent être exigés pour chiffrer. */
export const QUOTE_FIELDS = [
  "service",
  "localisation",
  "surface_m2",
  "quantite",
  "niveau_salissure",
  "date_souhaitee",
  "etage_ascenseur",
] as const;
export type QuoteField = (typeof QUOTE_FIELDS)[number];

export const QUOTE_FIELD_LABELS: Record<QuoteField, string> = {
  service: "Type de prestation",
  localisation: "Adresse ou code postal du lieu",
  surface_m2: "Surface (m²)",
  quantite: "Quantité (nombre de places, de fenêtres…)",
  niveau_salissure: "Niveau de salissure",
  date_souhaitee: "Date souhaitée",
  etage_ascenseur: "Étage et ascenseur",
};

/**
 * Catalogue des TYPES de prestation (structure du métier, pas des prix).
 * Les prix vivent dans `price_rules` ; l'activation d'un service se règle en base.
 */
export const SERVICES = {
  fin_de_bail: {
    label: "Ménage fin de bail / état des lieux",
    segment: "particulier",
    required: ["localisation", "surface_m2", "niveau_salissure"],
  },
  apres_demenagement: {
    label: "Nettoyage après déménagement",
    segment: "particulier",
    required: ["localisation", "surface_m2", "niveau_salissure"],
  },
  apres_travaux: {
    label: "Nettoyage après travaux",
    segment: "particulier",
    required: ["localisation", "surface_m2", "niveau_salissure"],
  },
  canape: {
    label: "Nettoyage de canapé",
    segment: "particulier",
    required: ["localisation", "quantite"],
  },
  matelas: {
    label: "Nettoyage de matelas",
    segment: "particulier",
    required: ["localisation", "quantite"],
  },
  tapis: {
    label: "Nettoyage de tapis",
    segment: "particulier",
    required: ["localisation", "quantite"],
  },
  moquette: {
    label: "Nettoyage de moquette",
    segment: "particulier",
    required: ["localisation", "surface_m2"],
  },
  fin_de_chantier: {
    label: "Nettoyage de fin de chantier",
    segment: "fin_de_chantier",
    required: ["localisation", "surface_m2", "niveau_salissure"],
  },
  parties_communes: {
    label: "Entretien des parties communes (copropriété)",
    segment: "copropriete",
    required: ["localisation", "surface_m2"],
  },
  bureaux_commerces: {
    label: "Nettoyage de bureaux / commerce",
    segment: "bureaux_commerces",
    required: ["localisation", "surface_m2"],
  },
  vitres: {
    label: "Lavage de vitres (logement)",
    segment: "particulier",
    required: ["localisation", "quantite"],
  },
  vitres_professionnels: {
    label: "Lavage de vitres et vitrines (commerce, bureaux)",
    segment: "bureaux_commerces",
    required: ["localisation", "quantite"],
  },
  vitres_copropriete: {
    label: "Lavage de vitres des parties communes (copropriété)",
    segment: "copropriete",
    required: ["localisation", "quantite"],
  },
} as const satisfies Record<string, { label: string; segment: Segment; required: readonly QuoteField[] }>;

export type ServiceKey = keyof typeof SERVICES;
export const SERVICE_KEYS = Object.keys(SERVICES) as ServiceKey[];

export function isServiceKey(value: unknown): value is ServiceKey {
  return typeof value === "string" && value in SERVICES;
}

/** Clés des agents (interrupteurs, mode simulation, journal). */
export const AGENT_KEYS = ["collecte", "devis", "relances", "pub", "veille"] as const;
export type AgentKey = (typeof AGENT_KEYS)[number];

export const AGENT_LABELS: Record<AgentKey, string> = {
  collecte: "Agent 1 — Collecte et qualification",
  devis: "Agent 2 — Pré-devis",
  relances: "Agent 3 — Relances et avis",
  pub: "Agent 4 — Publicité Meta",
  veille: "Agent 5 — Veille B2B",
};

export const USER_ROLES = ["proprietaire", "employe"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const APPROVAL_TYPES = [
  "devis",
  "pub",
  "budget",
  "email_prospection",
  "reponse_avis",
  /** Message sortant dont le modèle n'est pas pré-approuvé. */
  "message",
] as const;
export type ApprovalType = (typeof APPROVAL_TYPES)[number];

/** Validations qui portent sur un message à envoyer (texte modifiable, envoi par lib/messaging). */
export const MESSAGE_APPROVAL_TYPES = ["message", "email_prospection"] as const satisfies readonly ApprovalType[];

export function isMessageApprovalType(type: string): type is (typeof MESSAGE_APPROVAL_TYPES)[number] {
  return (MESSAGE_APPROVAL_TYPES as readonly string[]).includes(type);
}

export const APPROVAL_STATUSES = ["en_attente", "valide", "modifie", "refuse", "annule"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const MESSAGE_CHANNELS = ["email", "sms", "telegram", "whatsapp", "messenger"] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

export const MESSAGE_DIRECTIONS = ["entrant", "sortant"] as const;
export type MessageDirection = (typeof MESSAGE_DIRECTIONS)[number];

export const MESSAGE_STATUSES = [
  /** Mode simulation : écrit en base, rien n'est envoyé. */
  "simule",
  /** Modèle non pré-approuvé : en attente dans la file de validation. */
  "en_attente_validation",
  "en_file",
  "envoye",
  "echec",
  /** Bloqué par un garde-fou (opposition, absence de consentement). */
  "bloque",
  "recu",
] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const ACTOR_TYPES = ["agent", "humain", "systeme"] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];

export const QUOTE_STATUSES = ["brouillon", "a_valider", "valide", "refuse", "envoye", "accepte", "perdu"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const PRICE_UNITS = ["m2", "heure", "forfait", "piece"] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];

export const JOB_STATUSES = ["planifie", "en_cours", "termine", "annule"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/**
 * Agenda de l'équipe (demande du dirigeant, 7 décembre 2026) : visites, rappels, rendez-vous et
 * absences, pour que les assistants à distance et l'équipe voient les mêmes créneaux.
 */
export const APPOINTMENT_KINDS = ["visite", "appel", "rendez_vous", "indisponible"] as const;
export type AppointmentKind = (typeof APPOINTMENT_KINDS)[number];

export const APPOINTMENT_STATUSES = ["prevu", "fait", "annule"] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export const AGENT_RUN_STATUSES = ["ok", "erreur", "sortie_invalide", "bloque"] as const;
export type AgentRunStatus = (typeof AGENT_RUN_STATUSES)[number];

export const OPT_OUT_KINDS = ["email", "phone"] as const;
export type OptOutKind = (typeof OPT_OUT_KINDS)[number];

export * from "./windows";
