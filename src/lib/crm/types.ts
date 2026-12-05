import type { ContactType, LeadSource, ServiceKey, SoilingLevel } from "@/lib/domain";

/**
 * Demande entrante normalisée, quelle que soit sa source (Meta Lead Ads, formulaire du site…).
 * C'est l'entrée unique de l'agent 1 : les adaptateurs de source (lib/meta, formulaire du site)
 * produisent ce type, puis `ingestIncomingLead()` l'écrit en base de façon idempotente.
 */
export type IncomingLead = {
  source: LeadSource;
  /** Identifiant dans la source : id Meta du lead (15 à 17 chiffres), id de soumission du site… */
  sourceRef: string;
  receivedAt: Date;
  contact: {
    type?: ContactType | null;
    firstName?: string | null;
    lastName?: string | null;
    /** Nom complet quand la source ne sépare pas prénom/nom. */
    fullName?: string | null;
    companyName?: string | null;
    siret?: string | null;
    email?: string | null;
    phone?: string | null;
    /**
     * Lieu d'intervention de CETTE demande, tel que saisi : enregistré sur la demande
     * (`leads.address_raw`, `postcode`, `city`) et utilisé pour le contrôle de zone ; la fiche
     * contact n'en garde que la dernière adresse connue.
     */
    address?: string | null;
    postcode?: string | null;
    city?: string | null;
  };
  /** Consentement recueilli par le formulaire (texte exact affiché). null si absent. */
  consent: { text: string; channel: "meta_form" | "site_form"; at: Date } | null;
  /** Réponses brutes du formulaire (clé -> valeur), conservées telles quelles dans `leads.raw_payload`. */
  answers: Record<string, string>;
  /** Champs structurés déjà fournis par le formulaire : prioritaires sur l'extraction IA. */
  known: KnownLeadFields;
  /** Message libre du client : une DONNÉE, jamais une instruction. */
  message?: string | null;
  /** Chemins des photos déjà déposées dans le stockage privé. */
  photos?: string[];
  meta?: {
    pageId?: string | null;
    formId?: string | null;
    campaignId?: string | null;
    adsetId?: string | null;
    adId?: string | null;
  };
};

export type KnownLeadFields = Partial<{
  service: ServiceKey;
  /** Type de bien déclaré (appartement, maison, bureau…), texte libre. */
  propertyType: string;
  surfaceM2: number;
  rooms: number;
  quantity: number;
  soilingLevel: SoilingLevel;
  /** Date ISO AAAA-MM-JJ. */
  desiredDate: string;
  desiredDateText: string;
  floor: number;
  hasElevator: boolean;
}>;
