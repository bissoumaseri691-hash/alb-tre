import { z } from "zod";
import { AGENT_KEYS, type AgentKey } from "@/lib/domain";

/**
 * Réglages en base (table `settings`, clé -> JSON).
 * Toute valeur propre à l'entreprise vit ici, jamais en dur dans le code.
 * Chaque clé a un schéma Zod et une valeur par défaut ; une valeur stockée invalide
 * est refusée à l'écriture et signalée à la lecture.
 */

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Format HH:MM attendu");

export const CompanySettingsSchema = z.object({
  /** Nom commercial. `[NOM_SOCIETE]` tant que le dirigeant ne l'a pas défini. */
  nom: z.string().min(1),
  raisonSociale: z.string().default(""),
  siret: z.string().default(""),
  adresse: z.string().default(""),
  telephone: z.string().default(""),
  email: z.string().default(""),
  siteWeb: z.string().default(""),
  couleurPrincipale: z.string().default("#0f766e"),
  /** Lien direct vers la demande d'avis Google (phase 3). */
  lienAvisGoogle: z.string().default(""),
  /** Mentions pour le PDF (phase 2) — à valider par le comptable. */
  assuranceRcPro: z.string().default(""),
});

const AgentSwitchSchema = z.object({
  /** Interrupteur : agent arrêté si false. */
  actif: z.boolean(),
  /** Mode simulation : écrit en base sans rien envoyer à l'extérieur. */
  simulation: z.boolean(),
  /** Un agent critique continue de tourner au-delà du plafond de coût IA mensuel. */
  critique: z.boolean(),
});
export type AgentSwitch = z.infer<typeof AgentSwitchSchema>;

export const AgentsSettingsSchema = z.object({
  /** Mode simulation global : prioritaire sur les réglages par agent. */
  simulationGlobale: z.boolean(),
  agents: z.object(
    Object.fromEntries(AGENT_KEYS.map((k) => [k, AgentSwitchSchema])) as Record<
      AgentKey,
      typeof AgentSwitchSchema
    >,
  ),
});

export const ModelPriceSchema = z.object({
  /** Prix en dollars US par million de jetons d'entrée / de sortie. */
  entreeUsdParMtok: z.number().nonnegative(),
  sortieUsdParMtok: z.number().nonnegative(),
});

export const AiSettingsSchema = z.object({
  /** Plafond de coût IA mensuel (euros) ; au-delà, les agents non critiques s'arrêtent. */
  plafondMensuelEur: z.number().positive(),
  modeleTri: z.string().min(1),
  modeleRedaction: z.string().min(1),
  prixModeles: z.record(z.string(), ModelPriceSchema),
  tauxUsdEur: z.number().positive(),
});

export const CollecteSettingsSchema = z.object({
  /** Canal préféré pour le message de complément quand email et téléphone sont connus. */
  canalComplement: z.enum(["sms", "email"]),
  /** Délai avant l'unique relance du complément (heures). */
  delaiRelanceComplementHeures: z.number().int().min(1).max(168),
  /** Texte exact de la case de consentement du formulaire Meta (conservé dans `contacts`). */
  texteConsentementMeta: z.string().min(1),
  /** Texte exact de la case de consentement du formulaire du site. */
  texteConsentementSite: z.string().min(1),
  /**
   * Correspondance entre les clés de questions du formulaire instantané Meta et les champs
   * de la fiche. Ex. { "surface": "surface_m2", "code_postal": "postcode" }.
   */
  correspondanceFormulaireMeta: z.record(z.string(), z.string()),
  /** Alerte si un lead reste non traité au-delà de ce délai (minutes). */
  alerteLeadNonTraiteMinutes: z.number().int().positive(),
  /** Durée de validité du lien de complément (jours). */
  validiteLienComplementJours: z.number().int().min(1).max(60),
  /**
   * Identifiants des formulaires Meta dont la case de consentement est OBLIGATOIRE.
   * Meta ne renvoie pas toujours la réponse à une case obligatoire : pour ces formulaires,
   * tout lead reçu a forcément coché la case, donc le consentement est enregistré avec le
   * texte `texteConsentementMeta`. Pour tout autre formulaire sans réponse explicite, le
   * consentement reste absent et un humain doit trancher.
   */
  formulairesMetaConsentementObligatoire: z.array(z.string().min(1)).default([]),
});

export const HorairesSettingsSchema = z.object({
  fuseau: z.string().min(1),
  /** Les SMS automatiques ne partent que dans cette plage ; sinon email, ou report au matin. */
  smsDebut: hhmm,
  smsFin: hhmm,
  /** Heure de l'email récapitulatif du matin. */
  recapMatin: hhmm,
});

export const NotificationsSettingsSchema = z.object({
  telegramActif: z.boolean(),
  emailRecapActif: z.boolean(),
});

export const SETTINGS_SCHEMAS = {
  societe: CompanySettingsSchema,
  agents: AgentsSettingsSchema,
  ia: AiSettingsSchema,
  collecte: CollecteSettingsSchema,
  horaires: HorairesSettingsSchema,
  notifications: NotificationsSettingsSchema,
} as const;

export type SettingKey = keyof typeof SETTINGS_SCHEMAS;
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTINGS_SCHEMAS)[K]>;
export const SETTING_KEYS = Object.keys(SETTINGS_SCHEMAS) as SettingKey[];

/**
 * Valeurs par défaut : de simples points de départ, toutes modifiables dans « Réglages ».
 * Par sécurité, le mode simulation global est ACTIVÉ au départ : rien ne part tant que le
 * propriétaire ne l'a pas désactivé volontairement.
 */
export const SETTINGS_DEFAULTS: { [K in SettingKey]: SettingValue<K> } = {
  societe: {
    nom: "[NOM_SOCIETE]",
    raisonSociale: "",
    siret: "",
    adresse: "",
    telephone: "",
    email: "",
    siteWeb: "",
    couleurPrincipale: "#0f766e",
    lienAvisGoogle: "",
    assuranceRcPro: "",
  },
  agents: {
    simulationGlobale: true,
    agents: {
      collecte: { actif: true, simulation: false, critique: true },
      devis: { actif: true, simulation: false, critique: true },
      relances: { actif: false, simulation: false, critique: false },
      pub: { actif: false, simulation: true, critique: false },
      veille: { actif: false, simulation: true, critique: false },
    },
  },
  ia: {
    plafondMensuelEur: 50,
    modeleTri: "claude-haiku-5-5",
    modeleRedaction: "claude-sonnet-5-5",
    // Tarifs officiels vérifiés le 10/11/2026 sur https://platform.claude.com/docs/en/about-claude/pricing
    // (routage « global » par défaut ; inference_geo "us" = x1,1). Haiku 5.5 : tarif des prompts
    // jusqu'à 100 000 jetons (au-delà : 0,50 $ / 2,50 $), nos prompts restent très en dessous.
    // À revérifier à chaque changement de modèle (voir src/lib/ai/README.md).
    prixModeles: {
      "claude-haiku-5-5": { entreeUsdParMtok: 0.1, sortieUsdParMtok: 0.5 },
      "claude-sonnet-5-5": { entreeUsdParMtok: 2, sortieUsdParMtok: 10 },
    },
    tauxUsdEur: 0.92,
  },
  collecte: {
    canalComplement: "sms",
    delaiRelanceComplementHeures: 24,
    texteConsentementMeta:
      "J'accepte d'être recontacté par {{nom_societe}} par téléphone, SMS ou email au sujet de ma demande",
    texteConsentementSite:
      "J'accepte d'être recontacté par {{nom_societe}} par téléphone, SMS ou email au sujet de ma demande",
    correspondanceFormulaireMeta: {
      full_name: "full_name",
      first_name: "first_name",
      last_name: "last_name",
      email: "email",
      phone_number: "phone",
      post_code: "postcode",
      zip_code: "postcode",
      city: "city",
      street_address: "address",
      type_de_bien: "type_de_bien",
      service: "service",
      surface: "surface_m2",
      date_souhaitee: "date_souhaitee",
    },
    alerteLeadNonTraiteMinutes: 30,
    validiteLienComplementJours: 14,
    formulairesMetaConsentementObligatoire: [],
  },
  horaires: {
    fuseau: "Europe/Paris",
    smsDebut: "08:30",
    smsFin: "20:00",
    recapMatin: "07:30",
  },
  notifications: {
    telegramActif: true,
    emailRecapActif: true,
  },
};
