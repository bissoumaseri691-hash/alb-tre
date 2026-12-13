import { and, eq, inArray, sql } from "drizzle-orm";
import { templates } from "@/db/schema";
import type { DbOrTx } from "@/db/types";

/**
 * Modèles de messages par défaut (agent 1).
 *
 * Règles de rédaction : français, poli, court ; SMS < 300 caractères une fois rendus (avec un lien
 * de mini-formulaire d'environ 150 caractères : les SMS contenant un lien ne citent pas le service).
 * Jamais de prix, de délai ferme ni de disponibilité. Aucun texte ne porte la mention
 * « Assistant automatique » (décision du dirigeant du 13 décembre 2026, voir disclosure.ts) :
 * l'email est signé par l'équipe, le SMS commence par « {{nom_societe}} : » pour que le client
 * sache qui lui écrit. Les anciens textes par défaut encore intacts en base sont remplacés au
 * prochain `seedDefaultTemplates` (`pnpm db:seed`).
 *
 * Ils sont insérés avec `approved_at` NULL : tant que le propriétaire ne les a pas approuvés
 * dans « Réglages », chaque envoi passe par la file de validation.
 */

export const TEMPLATE_KEYS = [
  "accuse_reception",
  "complement_infos",
  "relance_complement",
  "refus_hors_zone",
  "devis_envoi",
  "relance_devis_1",
  "relance_devis_2",
  "relance_devis_3",
  "avis_demande",
  "avis_relance",
  "prospection_syndic",
  "prospection_entreprise",
  "prospection_relance",
  "prospection_derniere",
] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

/** Variables autorisées dans un modèle. `nom_societe`, `telephone_societe` et `lien_desinscription` sont fournies par le système. */
export const TEMPLATE_VARIABLES = [
  "prenom",
  "nom_societe",
  "service",
  "lien_formulaire",
  "telephone_societe",
  "lien_desinscription",
  /** Envoi du devis (phase 2d) : numéro et message d'accompagnement validé. */
  "numero_devis",
  "message_devis",
  /** Demande d'avis (phase 3c) : lien d'avis Google de Réglages > Société. */
  "lien_avis",
  /**
   * Prospection B2B (phase 5b-2) : nom de l'entreprise visée, phrase d'accroche calculée par le
   * code à partir de la source publique, signature (nom de la personne qui prépare l'email) et
   * adresse du site.
   */
  "nom_entreprise",
  "accroche",
  "signature",
  "lien_site",
  /**
   * Relances de prospection : de quoi parle l'email (« les vitres de vos locaux », tiré de la
   * source par le code) et objet du premier email (la relance arrive dans la même conversation).
   */
  "sujet",
  "objet",
] as const;
export type TemplateVariable = (typeof TEMPLATE_VARIABLES)[number];

/** Variables calculées par lib/messaging (l'appelant ne peut pas les imposer). */
export const SYSTEM_TEMPLATE_VARIABLES = ["nom_societe", "telephone_societe", "lien_desinscription"] as const;

export const TEMPLATE_LABELS: Record<TemplateKey, string> = {
  accuse_reception: "Accusé de réception",
  complement_infos: "Demande de compléments",
  relance_complement: "Relance du complément",
  refus_hors_zone: "Refus hors zone",
  devis_envoi: "Envoi du devis",
  relance_devis_1: "Relance du devis (J+2)",
  relance_devis_2: "Relance du devis (J+7)",
  relance_devis_3: "Dernière relance du devis (J+14)",
  avis_demande: "Demande d'avis (J+1)",
  avis_relance: "Relance de la demande d'avis (J+5)",
  prospection_syndic: "Prospection : syndic de copropriétés",
  prospection_entreprise: "Prospection : société nouvelle",
  prospection_relance: "Prospection : relance",
  prospection_derniere: "Prospection : dernier message",
};

/**
 * Emails de prospection B2B : toujours validés un par un (jamais pré-approuvés), envoyés par la
 * boîte de la société (SMTP), jamais par SMS.
 */
export const PROSPECTION_TEMPLATE_KEYS = [
  "prospection_syndic",
  "prospection_entreprise",
  "prospection_relance",
  "prospection_derniere",
] as const satisfies readonly TemplateKey[];
export type ProspectionTemplateKey = (typeof PROSPECTION_TEMPLATE_KEYS)[number];

/** Relances d'un email de prospection resté sans réponse (même conversation que le premier). */
export const PROSPECTION_FOLLOW_UP_KEYS = ["prospection_relance", "prospection_derniere"] as const satisfies readonly ProspectionTemplateKey[];
export type ProspectionFollowUpKey = (typeof PROSPECTION_FOLLOW_UP_KEYS)[number];

export function isProspectionTemplate(key: string | null | undefined): key is ProspectionTemplateKey {
  return (PROSPECTION_TEMPLATE_KEYS as readonly string[]).includes(key ?? "");
}

export function isProspectionFollowUp(key: string | null | undefined): key is ProspectionFollowUpKey {
  return (PROSPECTION_FOLLOW_UP_KEYS as readonly string[]).includes(key ?? "");
}

/** Modèles sans version SMS (pièce jointe : email seulement). */
export const EMAIL_ONLY_TEMPLATE_KEYS: readonly TemplateKey[] = ["devis_envoi", ...PROSPECTION_TEMPLATE_KEYS];

export type DefaultTemplate = {
  key: TemplateKey;
  channel: "email" | "sms";
  subject: string | null;
  body: string;
  variables: TemplateVariable[];
  description: string;
  /**
   * Anciens textes par défaut de ce modèle : un modèle encore identique à l'un d'eux en base
   * (jamais retouché, jamais approuvé) est remplacé par le nouveau texte au prochain semis.
   */
  replaces?: ReadonlyArray<{ subject: string | null; body: string }>;
};

const ALL: TemplateVariable[] = [...TEMPLATE_VARIABLES];

export const DEFAULT_TEMPLATES: readonly DefaultTemplate[] = [
  // --- Accusé de réception -------------------------------------------------
  {
    key: "accuse_reception",
    channel: "email",
    subject: "Votre demande a bien été reçue – {{nom_societe}}",
    body: [
      "Bonjour {{prenom}},",
      "",
      "Nous avons bien reçu votre demande ({{service}}). Un membre de notre équipe l'étudie et reviendra vers vous.",
      "",
      "Vous pouvez répondre directement à cet email si vous souhaitez ajouter une précision.",
      "",
      "Bien cordialement,",
      "L'équipe {{nom_societe}}",
    ].join("\n"),
    variables: ALL,
    description: "Première réponse automatique à une demande entrante.",
  },
  {
    key: "accuse_reception",
    channel: "sms",
    subject: null,
    body:
      "{{nom_societe}} : bonjour {{prenom}}, nous avons bien reçu votre demande ({{service}}). " +
      "Un membre de l'équipe l'étudie et reviendra vers vous.",
    variables: ALL,
    description: "Première réponse automatique à une demande entrante (SMS).",
  },

  // --- Demande de compléments ----------------------------------------------
  {
    key: "complement_infos",
    channel: "email",
    subject: "Quelques précisions pour votre demande – {{nom_societe}}",
    body: [
      "Bonjour {{prenom}},",
      "",
      "Merci pour votre demande ({{service}}). Pour la préparer, il nous manque quelques informations.",
      "Vous pouvez les compléter ici :",
      "{{lien_formulaire}}",
      "",
      "Merci, et bien cordialement,",
      "L'équipe {{nom_societe}}",
    ].join("\n"),
    variables: ALL,
    description: "Message unique de complément, avec le lien vers le mini-formulaire prérempli.",
  },
  {
    key: "complement_infos",
    channel: "sms",
    subject: null,
    body:
      "{{nom_societe}} : bonjour {{prenom}}, pour préparer votre demande, " +
      "merci de compléter ces informations : {{lien_formulaire}}",
    variables: ALL,
    description: "Message unique de complément (SMS), avec le lien vers le mini-formulaire.",
  },

  // --- Relance du complément (une seule, à J+1) ----------------------------
  {
    key: "relance_complement",
    channel: "email",
    subject: "Rappel : votre demande – {{nom_societe}}",
    body: [
      "Bonjour {{prenom}},",
      "",
      "Petit rappel : pour préparer votre demande ({{service}}), il nous manque encore quelques informations.",
      "Vous pouvez les compléter ici :",
      "{{lien_formulaire}}",
      "",
      "Sans réponse de votre part, nous ne vous relancerons pas.",
      "",
      "Bien cordialement,",
      "L'équipe {{nom_societe}}",
    ].join("\n"),
    variables: ALL,
    description: "Relance unique du complément (J+1 au maximum).",
  },
  {
    key: "relance_complement",
    channel: "sms",
    subject: null,
    body:
      "{{nom_societe}} : petit rappel, pour préparer votre demande, " +
      "merci de compléter ces informations : {{lien_formulaire}}",
    variables: ALL,
    description: "Relance unique du complément (SMS).",
  },

  // --- Refus hors zone ------------------------------------------------------
  {
    key: "refus_hors_zone",
    channel: "email",
    subject: "Votre demande – {{nom_societe}}",
    body: [
      "Bonjour {{prenom}},",
      "",
      "Merci pour votre demande ({{service}}). Malheureusement, l'adresse indiquée se trouve en dehors de notre zone d'intervention : nous ne pouvons pas y donner suite.",
      "",
      "Nous vous remercions de votre compréhension et vous souhaitons de trouver un prestataire près de chez vous.",
      "",
      "Bien cordialement,",
      "L'équipe {{nom_societe}}",
    ].join("\n"),
    variables: ALL,
    description: "Réponse polie à une demande hors de la zone desservie.",
  },
  {
    key: "refus_hors_zone",
    channel: "sms",
    subject: null,
    body:
      "{{nom_societe}} : bonjour {{prenom}}, merci pour votre demande. " +
      "L'adresse indiquée est en dehors de notre zone d'intervention : nous ne pouvons malheureusement pas y donner suite.",
    variables: ALL,
    description: "Réponse polie à une demande hors zone (SMS).",
  },
  // --- Envoi du devis (phase 2d, email seulement : le PDF est en pièce jointe) ------
  {
    key: "devis_envoi",
    channel: "email",
    subject: "Votre devis {{numero_devis}} – {{nom_societe}}",
    body: [
      "Bonjour {{prenom}},",
      "",
      "{{message_devis}}",
      "",
      "Vous trouverez notre devis n° {{numero_devis}} en pièce jointe (PDF).",
      "Pour toute question, répondez simplement à cet email ou appelez-nous au {{telephone_societe}}.",
      "",
      "Bien cordialement,",
      "L'équipe {{nom_societe}}",
    ].join("\n"),
    variables: ["prenom", "nom_societe", "telephone_societe", "lien_desinscription", "numero_devis", "message_devis"],
    description: "Envoi du devis validé, avec le PDF en pièce jointe et le message d'accompagnement validé.",
  },
  // --- Relances du devis envoyé (agent 3) : J+2, J+7, J+14 ---------------------------
  {
    key: "relance_devis_1",
    channel: "email",
    subject: "Votre devis {{numero_devis}} – {{nom_societe}}",
    body: [
      "Bonjour {{prenom}},",
      "",
      "Nous vous avons envoyé il y a quelques jours notre devis n° {{numero_devis}}. Avez-vous pu le consulter ?",
      "Pour toute question, répondez simplement à cet email ou appelez-nous au {{telephone_societe}}.",
      "",
      "Bien cordialement,",
      "L'équipe {{nom_societe}}",
    ].join("\n"),
    variables: ["prenom", "nom_societe", "telephone_societe", "lien_desinscription", "numero_devis"],
    description: "Première relance, deux jours après l'envoi du devis.",
  },
  {
    key: "relance_devis_1",
    channel: "sms",
    subject: null,
    body:
      "{{nom_societe}} : bonjour {{prenom}}, avez-vous pu consulter notre devis n° {{numero_devis}} ? " +
      "Une question : {{telephone_societe}}.",
    variables: ["prenom", "nom_societe", "telephone_societe", "lien_desinscription", "numero_devis"],
    description: "Première relance, deux jours après l'envoi du devis (SMS).",
  },
  {
    key: "relance_devis_2",
    channel: "email",
    subject: "Notre devis {{numero_devis}} – {{nom_societe}}",
    body: [
      "Bonjour {{prenom}},",
      "",
      "Nous revenons vers vous au sujet de notre devis n° {{numero_devis}}.",
      "S'il ne correspond pas tout à fait à votre besoin, dites-le-nous : nous pouvons en parler et l'adapter.",
      "Vous pouvez répondre à cet email ou nous appeler au {{telephone_societe}}.",
      "",
      "Bien cordialement,",
      "L'équipe {{nom_societe}}",
    ].join("\n"),
    variables: ["prenom", "nom_societe", "telephone_societe", "lien_desinscription", "numero_devis"],
    description: "Deuxième relance, une semaine après l'envoi du devis.",
  },
  {
    key: "relance_devis_2",
    channel: "sms",
    subject: null,
    body:
      "{{nom_societe}} : bonjour {{prenom}}, notre devis n° {{numero_devis}} vous convient-il ? " +
      "Nous pouvons l'adapter : {{telephone_societe}}.",
    variables: ["prenom", "nom_societe", "telephone_societe", "lien_desinscription", "numero_devis"],
    description: "Deuxième relance, une semaine après l'envoi du devis (SMS).",
  },
  {
    key: "relance_devis_3",
    channel: "email",
    subject: "Dernier message au sujet de votre devis {{numero_devis}}",
    body: [
      "Bonjour {{prenom}},",
      "",
      "Un dernier message au sujet de notre devis n° {{numero_devis}}. Sans nouvelles de votre part, nous ne vous relancerons plus.",
      "Vous pouvez bien sûr nous recontacter à tout moment au {{telephone_societe}} ou en répondant à cet email.",
      "",
      "Bien cordialement,",
      "L'équipe {{nom_societe}}",
    ].join("\n"),
    variables: ["prenom", "nom_societe", "telephone_societe", "lien_desinscription", "numero_devis"],
    description: "Dernière relance, deux semaines après l'envoi du devis.",
  },
  {
    key: "relance_devis_3",
    channel: "sms",
    subject: null,
    body:
      "{{nom_societe}} : bonjour {{prenom}}, dernier message au sujet de notre devis n° {{numero_devis}}. " +
      "Nous restons à votre disposition : {{telephone_societe}}.",
    variables: ["prenom", "nom_societe", "telephone_societe", "lien_desinscription", "numero_devis"],
    description: "Dernière relance, deux semaines après l'envoi du devis (SMS).",
  },
  // --- Demande d'avis après une intervention (agent 3) : J+1, une relance à J+5 ---------
  // Règles Google : demandée à TOUS les clients, sans tri selon la satisfaction, sans contrepartie.
  {
    key: "avis_demande",
    channel: "email",
    subject: "Votre avis compte pour nous – {{nom_societe}}",
    body: [
      "Bonjour {{prenom}},",
      "",
      "Merci de nous avoir fait confiance pour votre intervention.",
      "Si vous avez un instant, votre avis sur Google aide d'autres clients à nous connaître :",
      "{{lien_avis}}",
      "",
      "Bien cordialement,",
      "L'équipe {{nom_societe}}",
    ].join("\n"),
    variables: ["prenom", "nom_societe", "telephone_societe", "lien_desinscription", "lien_avis"],
    description: "Demande d'avis Google, le lendemain d'une intervention terminée.",
  },
  {
    key: "avis_demande",
    channel: "sms",
    subject: null,
    body:
      "{{nom_societe}} : bonjour {{prenom}}, merci pour votre confiance. " +
      "Votre avis sur Google nous aide beaucoup : {{lien_avis}}",
    variables: ["prenom", "nom_societe", "telephone_societe", "lien_desinscription", "lien_avis"],
    description: "Demande d'avis Google, le lendemain d'une intervention terminée (SMS).",
  },
  {
    key: "avis_relance",
    channel: "email",
    subject: "Un petit avis sur notre intervention ? – {{nom_societe}}",
    body: [
      "Bonjour {{prenom}},",
      "",
      "Nous nous permettons un dernier message : si vous avez une minute, votre avis sur Google nous serait précieux.",
      "{{lien_avis}}",
      "",
      "Merci, et à bientôt.",
      "L'équipe {{nom_societe}}",
    ].join("\n"),
    variables: ["prenom", "nom_societe", "telephone_societe", "lien_desinscription", "lien_avis"],
    description: "Unique relance de la demande d'avis, cinq jours après l'intervention.",
  },
  {
    key: "avis_relance",
    channel: "sms",
    subject: null,
    body: "{{nom_societe}} : bonjour {{prenom}}, un avis sur Google nous aiderait beaucoup : {{lien_avis}} Merci !",
    variables: ["prenom", "nom_societe", "telephone_societe", "lien_desinscription", "lien_avis"],
    description: "Unique relance de la demande d'avis, cinq jours après l'intervention (SMS).",
  },
  // --- Prospection B2B (agent 5, phase 5b-2) : email seulement, validé un par un ---------------
  // Écrits comme un email de personne à personne (décision du dirigeant du 13 décembre 2026 :
  // « le client veut un humain ») : courts, partant de
  // la situation du destinataire, une seule demande facile (répondre). Aucune IA ne les rédige :
  // modèle fixe, accroche tirée de la source publique par le code, chaque email relu et envoyé
  // par le dirigeant depuis la boîte de la société. Ni prix ni promesse de délai. Sans numéro de
  // téléphone (décision du dirigeant, 13 décembre 2026 : en intervention, il ne peut souvent pas
  // décrocher) : le prospect répond par email. Le pied de page
  // (identité, source de l'adresse, droits, désinscription) est ajouté par lib/messaging.
  {
    key: "prospection_syndic",
    channel: "email",
    subject: "Vitres des parties communes",
    body: [
      "Bonjour,",
      "",
      "{{accroche}}",
      "",
      "Nous lavons les vitres des parties communes dans le secteur, des portes d'entrée aux verrières, au rythme choisi pour chaque immeuble.",
      "",
      "Si l'un de vos immeubles en a besoin, je peux passer le voir et vous envoyer un devis. Une simple réponse à cet email suffit.",
      "",
      "Bien cordialement,",
      "",
      "{{signature}}",
      "{{nom_societe}}",
      "{{lien_site}}",
    ].join("\n"),
    variables: ["nom_societe", "telephone_societe", "lien_desinscription", "nom_entreprise", "accroche", "signature", "lien_site"],
    description: "Premier email à un syndic professionnel qui gère des copropriétés dans la zone (registre national des copropriétés).",
    replaces: [
      {
        // Texte du 13 décembre 2026, 11 h (avec le téléphone, retiré à la demande du dirigeant).
        subject: "Vitres des parties communes",
        body: [
          "Bonjour,",
          "",
          "{{accroche}}",
          "",
          "Nous lavons les vitres des parties communes dans le secteur, des portes d'entrée aux verrières, au rythme choisi pour chaque immeuble.",
          "",
          "Si l'un de vos immeubles en a besoin, je peux passer le voir et vous envoyer un devis. Une simple réponse à cet email suffit.",
          "",
          "Bien cordialement,",
          "",
          "{{signature}}",
          "{{nom_societe}}",
          "{{telephone_societe}}",
          "{{lien_site}}",
        ].join("\n"),
      },
      {
        subject: "Vitres des parties communes – {{nom_societe}}",
        body: [
          "Assistant automatique de {{nom_societe}} : bonjour,",
          "",
          "{{accroche}}",
          "",
          "Nous nettoyons les vitres des parties communes : portes d'entrée, halls vitrés, cages d'escalier et verrières. Le passage se fait au rythme choisi pour chaque immeuble, sur devis établi après visite.",
          "",
          "Si un de vos immeubles en a besoin, répondez simplement à cet email ou appelez-nous au {{telephone_societe}}.",
          "",
          "Bien cordialement,",
          "{{signature}}",
          "{{nom_societe}} – {{lien_site}}",
        ].join("\n"),
      },
    ],
  },
  {
    key: "prospection_entreprise",
    channel: "email",
    subject: "Vitres de vos locaux",
    body: [
      "Bonjour,",
      "",
      "{{accroche}}",
      "",
      "Nous lavons les vitres des commerces, bureaux et cabinets du secteur, vitrine comprise, dedans comme dehors, en passage ponctuel ou régulier.",
      "",
      "Si c'est utile pour vos locaux, je peux passer les voir et vous envoyer un devis. Une simple réponse à cet email suffit.",
      "",
      "Bien cordialement,",
      "",
      "{{signature}}",
      "{{nom_societe}}",
      "{{lien_site}}",
    ].join("\n"),
    variables: ["nom_societe", "telephone_societe", "lien_desinscription", "nom_entreprise", "accroche", "signature", "lien_site"],
    description: "Premier email à une société nouvellement installée dans la zone (BODACC).",
    replaces: [
      {
        // Texte du 13 décembre 2026, 11 h (avec le téléphone, retiré à la demande du dirigeant).
        subject: "Vitres de vos locaux",
        body: [
          "Bonjour,",
          "",
          "{{accroche}}",
          "",
          "Nous lavons les vitres des commerces, bureaux et cabinets du secteur, vitrine comprise, dedans comme dehors, en passage ponctuel ou régulier.",
          "",
          "Si c'est utile pour vos locaux, je peux passer les voir et vous envoyer un devis. Une simple réponse à cet email suffit.",
          "",
          "Bien cordialement,",
          "",
          "{{signature}}",
          "{{nom_societe}}",
          "{{telephone_societe}}",
          "{{lien_site}}",
        ].join("\n"),
      },
      {
        subject: "Vos vitres – {{nom_societe}}",
        body: [
          "Assistant automatique de {{nom_societe}} : bonjour,",
          "",
          "{{accroche}}",
          "",
          "Nous nettoyons les vitres des commerces, bureaux et cabinets : vitrine, porte d'entrée, baies, dedans comme dehors. En passage ponctuel ou régulier, sur devis.",
          "",
          "Si cela peut vous être utile, répondez simplement à cet email ou appelez-nous au {{telephone_societe}}.",
          "",
          "Bien cordialement,",
          "{{signature}}",
          "{{nom_societe}} – {{lien_site}}",
        ].join("\n"),
      },
    ],
  },
  // Relances : au plus deux, seulement si le premier email est parti et que le prospect n'a pas
  // bougé dans le pipeline ; chacune relue et validée comme le premier email. Même objet que le
  // premier : elles arrivent dans la même conversation chez le destinataire.
  {
    key: "prospection_relance",
    channel: "email",
    subject: "{{objet}}",
    body: [
      "Bonjour,",
      "",
      "Je reviens vers vous pour {{sujet}}, au cas où mon premier message serait passé inaperçu.",
      "",
      "Si le sujet est déjà réglé, un simple « non merci » me suffit. Sinon, je peux passer voir les lieux et vous envoyer un devis.",
      "",
      "Bien cordialement,",
      "",
      "{{signature}}",
      "{{nom_societe}}",
      "{{lien_site}}",
    ].join("\n"),
    variables: ["nom_societe", "telephone_societe", "lien_desinscription", "nom_entreprise", "sujet", "objet", "signature", "lien_site"],
    description:
      "Relance d'un email de prospection resté sans réponse (délai : Réglages > Veille B2B). Même objet que le premier email, pour arriver dans la même conversation.",
  },
  {
    key: "prospection_derniere",
    channel: "email",
    subject: "{{objet}}",
    body: [
      "Bonjour,",
      "",
      "Je vous écris une dernière fois pour {{sujet}}, sans vouloir encombrer votre boîte.",
      "",
      "Si le besoin se présente plus tard, une simple réponse à cet email suffit. Ce sera avec plaisir.",
      "",
      "Bien cordialement,",
      "",
      "{{signature}}",
      "{{nom_societe}}",
      "{{lien_site}}",
    ].join("\n"),
    variables: ["nom_societe", "telephone_societe", "lien_desinscription", "nom_entreprise", "sujet", "objet", "signature", "lien_site"],
    description: "Dernier email de prospection, après une relance restée sans réponse. Ensuite, plus rien ne part vers ce prospect.",
  },
];

const LEGACY_DISCLOSURE = "Assistant automatique de {{nom_societe}} : ";

/** Anciens textes par défaut d'un modèle : ceux listés, et le texte actuel avec l'ancienne mention. */
export function legacyBodies(t: DefaultTemplate): string[] {
  const withMention = t.body.startsWith("{{nom_societe}} : ")
    ? `Assistant automatique de ${t.body}`
    : `${LEGACY_DISCLOSURE}${t.body.charAt(0).toLowerCase()}${t.body.slice(1)}`;
  return [...(t.replaces ?? []).map((r) => r.body), withMention];
}

/**
 * Insère les modèles manquants et remplace un ancien texte par défaut resté intact (voir
 * `legacyBodies`) ; n'écrase jamais un texte modifié dans Réglages, ni une approbation.
 * `keys` : seulement ces modèles (ex. ceux de la prospection, à leur première utilisation).
 */
export async function seedDefaultTemplates(db: DbOrTx, keys?: readonly TemplateKey[]): Promise<void> {
  for (const t of DEFAULT_TEMPLATES) {
    if (keys && !keys.includes(t.key)) continue;
    await db
      .insert(templates)
      .values({
        key: t.key,
        channel: t.channel,
        subject: t.subject,
        body: t.body,
        variables: t.variables,
        description: t.description,
        approvedAt: null,
        approvedBy: null,
      })
      .onConflictDoNothing({ target: [templates.key, templates.channel] });
    // Texte par défaut d'avant, jamais retouché : remplacé. L'approbation éventuelle est gardée
    // (même message, sans la mention « Assistant automatique », retirée à la demande du dirigeant) ;
    // un texte modifié dans Réglages n'est jamais touché.
    await db
      .update(templates)
      .set({ subject: t.subject, body: t.body, variables: t.variables, description: t.description, updatedAt: sql`now()` })
      .where(and(eq(templates.key, t.key), eq(templates.channel, t.channel), inArray(templates.body, legacyBodies(t))));
  }
}
