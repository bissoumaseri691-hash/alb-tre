import { z } from "zod";
import { AGENT_KEYS, SERVICE_KEYS, WINDOW_PLACES, type AgentKey, type ServiceKey } from "@/lib/domain";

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
  /**
   * Adresse affichée dans les mentions légales du site à la place de `adresse` (siège au domicile
   * du dirigeant : adresse de domiciliation, ou commune seule en attendant). Vide : `adresse`.
   * Les devis et contrats portent toujours `adresse` (mention obligatoire).
   */
  adressePublique: z.string().default(""),
  telephone: z.string().default(""),
  email: z.string().default(""),
  siteWeb: z.string().default(""),
  couleurPrincipale: z.string().default("#1c2b3a"),
  /** Lien direct vers la demande d'avis Google (phase 3). */
  lienAvisGoogle: z.string().default(""),
  /** Mentions pour le PDF (phase 2) — à valider par le comptable. */
  assuranceRcPro: z.string().default(""),
  /** Mentions légales du site : forme juridique et capital (« SAS au capital de 1 000 € »). */
  formeJuridique: z.string().default(""),
  /** Immatriculation (« RCS Melun 123 456 789 »). */
  rcs: z.string().default(""),
  /** Directeur ou directrice de la publication du site (nom et prénom). */
  directeurPublication: z.string().default(""),
  /** Hébergeur du site : nom, adresse et téléphone (obligatoire dans les mentions légales). */
  hebergeur: z.string().default(""),
  /**
   * Fiches de la société sur d'autres sites (référencement local) : déclarées à Google comme
   * « même entreprise » (`sameAs`) et affichées en pied de page. Vides : non publiées.
   */
  lienFicheGoogle: z.string().default(""),
  lienPagesJaunes: z.string().default(""),
  lienFacebook: z.string().default(""),
  lienInstagram: z.string().default(""),
});

/** Code officiel géographique (INSEE) d'une commune : 5 caractères, 2A/2B pour la Corse. */
const citycode = z.string().regex(/^(\d{2}|2A|2B)\d{3}$/, "Code INSEE de commune attendu (5 caractères)");

/**
 * Site vitrine : comment la zone est présentée au public. La zone desservie elle-même (dépôt,
 * rayon, communes incluses) reste dans `service_areas` ; ici, seulement l'affichage.
 */
export const SiteSettingsSchema = z.object({
  /** Nom de la zone affiché (« Sud Seine-et-Marne »). Vide : ville et département du dépôt. */
  nomZone: z.string().trim().max(80).default(""),
  /**
   * Secteurs présentés sur le site. `ville` : ville principale du secteur (titres et
   * référencement de l'accueil). `communes` : communes du secteur (codes INSEE) ; chacune a sa
   * page si un texte lui est consacré (src/content/communes.ts).
   */
  secteurs: z
    .array(
      z.object({
        nom: z.string().trim().min(1).max(80),
        ville: z.string().trim().min(1).max(80),
        communes: z.array(citycode).max(40),
      }),
    )
    .max(8)
    .default([]),
  /**
   * Page « Tarifs » et prix « dès … » sur le site, tirés de la grille des vitres (décision du
   * dirigeant). Désactivée par défaut : le site ne publie aucun prix sans son accord.
   */
  afficherTarifs: z.boolean().default(false),
  /**
   * Promesses annoncées sur le site (décision du dirigeant, 8 décembre 2026), jamais écrites en dur :
   * numéro WhatsApp public (vide : pas de bouton), délai d'envoi du devis en heures (0 : pas de
   * promesse de délai), interventions possibles le week-end.
   */
  whatsapp: z.string().trim().max(30).default(""),
  devisSousHeures: z.number().int().min(0).max(168).default(0),
  interventionWeekend: z.boolean().default(false),
  /**
   * Date des premières interventions (« AAAA-MM-JJ ») : le mode appel ne propose aucun créneau
   * avant. Le site ne l'annonce plus (demande du dirigeant du 14 décembre 2026). Vide : aucune limite.
   */
  debutInterventions: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date attendue (AAAA-MM-JJ)")
    .nullable()
    .default(null),
  /** Bloc « En vidéo » de l'accueil (société de vitres). Décoché : masqué, le temps de tourner de nouvelles vidéos. */
  afficherVideos: z.boolean().default(true),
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
  /**
   * Prestations que la société propose aujourd'hui (clés du catalogue `SERVICES`). Le site et
   * les formulaires n'affichent qu'elles ; l'agent 1 ne connaît qu'elles et traite toute autre
   * demande comme « hors catalogue » (rejet motif « prestation non proposée »). Par défaut : tout
   * le catalogue.
   */
  prestationsProposees: z
    .array(z.enum(SERVICE_KEYS as [ServiceKey, ...ServiceKey[]]))
    .min(1)
    .default(() => [...SERVICE_KEYS]),
});

export const HorairesSettingsSchema = z.object({
  fuseau: z.string().min(1),
  /** Les SMS automatiques ne partent que dans cette plage ; sinon email, ou report au matin. */
  smsDebut: hhmm,
  smsFin: hhmm,
  /** Heure de l'email récapitulatif du matin. */
  recapMatin: hhmm,
});

/** Nom d'un modèle WhatsApp (minuscules, chiffres, « _ »), vide = non utilisé. */
const whatsappTemplateName = z.string().trim().max(512).regex(/^[a-z0-9_]*$/, "Nom de modèle WhatsApp attendu (minuscules, chiffres, _)");

export const NotificationsSettingsSchema = z.object({
  telegramActif: z.boolean(),
  emailRecapActif: z.boolean(),
  /**
   * Alerte de rappel : dès qu'une demande du site ou de Meta arrive, les propriétaires sont
   * prévenus (WhatsApp, sinon Telegram) pour rappeler dans les 5 minutes.
   */
  alerteRappelActive: z.boolean().default(true),
  /** Relances si personne n'a rappelé, en minutes après la réception (aux heures d'appel seulement). */
  relancesRappelMinutes: z.array(z.number().int().min(1).max(240)).max(3).default([5, 15]),
  /** Modèles WhatsApp approuvés par Meta (noms exacts, voir docs/whatsapp.md). */
  whatsappModeleAlerte: whatsappTemplateName.default("alerte_nouvelle_demande"),
  whatsappModeleRelance: whatsappTemplateName.default("relance_rappel"),
  /**
   * Modèle des autres notifications internes (devis à valider, erreurs, rapports…), 2 variables
   * (titre, détail) et un bouton dont l'adresse finit par le chemin dans le CRM. Vide : ces
   * notifications ne partent que par Telegram. Demande du dirigeant du 13 décembre 2026 (son
   * compte Telegram est limité).
   */
  whatsappModeleNotification: whatsappTemplateName.default(""),
  /** Langue des modèles WhatsApp, telle que déclarée chez Meta (« fr »). */
  whatsappLangue: z.string().trim().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, "Code de langue attendu (fr, fr_FR…)").default("fr"),
  /**
   * Personnes à qui les nouvelles demandes sont assignées d'office (ex. les assistantes qui
   * rappellent les clients) : celle qui reçoit la demande reçoit aussi l'alerte de rappel, en plus
   * des propriétaires. À plusieurs, chacune son tour. Liste vide : personne.
   * Décisions du dirigeant du 8 décembre 2026 (une personne, puis « chacune son tour »). La
   * première version enregistrait un seul identifiant (ou `null`) : il est lu comme une liste.
   */
  assignerNouvellesDemandesA: z
    .preprocess((v) => (v == null ? [] : typeof v === "string" ? [v] : v), z.array(z.guid()).max(20))
    .default([]),
});

const civilDateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date AAAA-MM-JJ attendue.")
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), "Date invalide.");

/**
 * Contrat d'entretien (prestations à passages réguliers) : clauses réglables, imprimées sur le
 * contrat produit avec un devis mensuel, trimestriel ou semestriel. Le contrat est FIGÉ à la
 * validation du devis : changer ces réglages ne modifie pas un contrat déjà établi.
 * Textes de départ à faire relire par un juriste avant le premier contrat.
 */
export const ContratSettingsSchema = z.object({
  /** Durée d'engagement en mois ; 0 = sans engagement (résiliable à tout moment, avec préavis). */
  dureeMois: z.number().int().min(0).max(24),
  /** Préavis de résiliation, en jours. */
  preavisJours: z.number().int().min(0).max(90),
  /** Délai pour reporter un passage sans frais, en heures. */
  delaiReportHeures: z.number().int().min(0).max(168),
  /** Garantie de résultat (celle annoncée dans les publicités). Vide : article omis. */
  garantie: z.string().trim().max(600),
  /**
   * Médiateur de la consommation (nom et site ou adresse) : obligatoire envers les particuliers
   * (art. L612-1 du Code de la consommation). Vide : « [à compléter] » en rouge sur le contrat.
   */
  mediateur: z.string().trim().max(400),
  /** Clauses ajoutées en fin de contrat (facultatif). */
  clausesSupplementaires: z.string().trim().max(3000),
});

/**
 * Offre de bienvenue : remise sur la 1re intervention d'un nouveau client, celle qu'annoncent
 * les publicités. Appliquée par le moteur de prix (non cumulable avec la remise de passage
 * régulier : la plus forte s'applique) aux demandes ARRIVÉES entre `du` et `au` (inclus, fuseau
 * des réglages). Désactivée par défaut.
 */
export const OffreBienvenueSettingsSchema = z
  .object({
    active: z.boolean(),
    /** Remise en points de base (2000 = 20 %), de 1 à 50 %. */
    remiseBp: z.number().int().min(100).max(5000),
    du: civilDateField.nullable(),
    au: civilDateField.nullable(),
    /** Lieux concernés (maison seulement par défaut : « forfait Maison ou Véranda »). */
    lieux: z.array(z.enum(WINDOW_PLACES)).min(1, "Choisissez au moins un lieu.").max(WINDOW_PLACES.length),
    /** Libellé de la ligne du devis, suivi du taux (« … (-20 %) »). */
    libelle: z.string().trim().min(3, "Libellé trop court.").max(80, "80 caractères au plus."),
  })
  .refine((v) => !v.du || !v.au || v.du <= v.au, { message: "La date de fin doit suivre la date de début.", path: ["au"] });

/**
 * Devis (phase 2) : TVA, plancher horaire, validité, équipe, crédit d'impôt « services à la
 * personne ». Les PRIX sont dans `price_rules` (Réglages > Grille tarifaire).
 */
export const DevisSettingsSchema = z
  .object({
    /** `franchise` : TVA non applicable (art. 293 B du CGI) ; `assujetti` : taux ci-dessous. */
    tvaMode: z.enum(["franchise", "assujetti"]).default("assujetti"),
    /** Taux de TVA en points de base (2000 = 20 %), particuliers / professionnels. */
    tauxTvaParticulierBp: z.number().int().min(0).max(10_000).default(2000),
    tauxTvaProBp: z.number().int().min(0).max(10_000).default(2000),
    /** Plancher horaire HT (SPEC : 26 €/h) : en dessous, le devis est signalé « sous le coût ». */
    plancherHoraireCents: z.number().int().min(0).max(100_000).default(2600),
    /** Durée de validité d'un devis (jours). */
    validiteJours: z.number().int().min(1).max(365).default(30),
    /** Au-delà de ce temps de travail estimé (minutes), le devis prévoit deux personnes. */
    seuilDeuxAgentsMinutes: z.number().int().min(15).max(2_400).default(240),
    /** Crédit d'impôt de 50 % (services à la personne) : actif seulement avec un numéro de déclaration. */
    sapActif: z.boolean().default(false),
    sapNumeroDeclaration: z.string().trim().max(40).default(""),
    /**
     * Coopérative de services à la personne dont la société est membre (« Unipros ») : c'est elle
     * qui porte la déclaration ci-dessus et qui facture les particuliers, avec sa TVA. Vide : la
     * société a sa propre déclaration et facture elle-même.
     */
    sapCooperative: z.string().trim().max(80).default(""),
    /** Page de la coopérative sur l'avance immédiate, liée depuis le haut de l'accueil. Vide : nom sans lien. */
    sapCooperativeLien: z.string().trim().max(300).default(""),
    /** TVA facturée par la coopérative aux particuliers (1000 = 10 %, entretien de la maison : art. 279 i du CGI). */
    sapCooperativeTvaBp: z.number().int().min(0).max(10_000).default(1000),
    /** Avance immédiate de l'Urssaf proposée aux clients : ils ne règlent que la part qui reste à leur charge. */
    sapAvanceImmediate: z.boolean().default(false),
    /** Conditions de paiement imprimées sur le devis (à valider par le comptable). Vide : « [à compléter] ». */
    conditionsPaiement: z.string().trim().max(1000).default(""),
  })
  .refine((v) => !v.sapActif || v.sapNumeroDeclaration.length > 0, {
    message: "Le crédit d'impôt demande le numéro de déclaration « services à la personne ».",
    path: ["sapNumeroDeclaration"],
  });

/**
 * Numérotation continue des devis validés (« D2026-0001 ») : préfixe, année en cours et dernier
 * numéro attribué. Avancée UNIQUEMENT par la validation d'un devis, sous verrou dans la même
 * transaction (lib/quotes/numbering.ts) : ni trou ni doublon. Réglable pour reprendre une
 * numérotation existante (dernier numéro déjà utilisé cette année).
 */
export const NumerotationSettingsSchema = z.object({
  prefixe: z.string().trim().regex(/^[A-Z]{1,4}$/, "Préfixe : 1 à 4 lettres majuscules"),
  /** Année du dernier numéro attribué ; null tant qu'aucun devis n'est validé. */
  annee: z.number().int().min(2000).max(2100).nullable(),
  dernier: z.number().int().min(0).max(999_999),
});

/**
 * Rémunération des assistantes (décision du dirigeant, 8 décembre 2026) : un pourcentage du prix
 * hors taxes de la prestation, plus élevé pour un gros chantier, acquis quand la PREMIÈRE
 * prestation de la demande est effectuée (un client en entretien régulier ne compte qu'une fois).
 * Le calcul est dans `lib/commissions`. Désactivée : aucune somme n'est enregistrée ni affichée.
 */
export const RemunerationSettingsSchema = z.object({
  active: z.boolean().default(false),
  /** Taux courant, en points de base (1000 = 10 %). */
  tauxBp: z.number().int().min(0).max(5000).default(1000),
  /** Prix hors taxes à partir duquel le taux « gros chantier » s'applique, en centimes. */
  seuilGrosChantierCents: z.number().int().min(0).max(100_000_00).default(200_00),
  tauxGrosChantierBp: z.number().int().min(0).max(5000).default(1300),
});

/** Interventions (phase 3) : check-list proposée à chaque nouvelle intervention. */
export const InterventionsSettingsSchema = z.object({
  checklist: z.array(z.string().trim().min(1).max(120)).max(20),
  /**
   * Durée retenue dans l'agenda pour une intervention dont le devis n'a pas de temps estimé
   * (sert à repérer les chevauchements).
   */
  dureeParDefautMinutes: z.number().int().min(15).max(12 * 60).default(120),
});

/**
 * Publicité Meta (agent 4, phase 4). Lecture des résultats, rapport quotidien, alertes et
 * propositions ; l'agent ne dépense rien et n'active rien sans un clic humain.
 */
export const PubliciteSettingsSchema = z.object({
  /** Compte publicitaire Meta (chiffres, sans « act_ »). Vide : l'agent 4 ne lit rien. */
  compteId: z.string().trim().regex(/^\d{0,25}$/, "Identifiant du compte : chiffres seulement, sans « act_ »"),
  /** Plafond de budget quotidien (SPEC `ad_daily_cap`) : aucune proposition au-delà. Centimes. */
  plafondJourCents: z.number().int().min(0).max(10_000_000),
  /** Alerte quand la dépense du jour dépasse ce seuil (centimes). */
  seuilDepenseJourCents: z.number().int().min(0).max(10_000_000),
  /** Proposer de couper une pub dont le coût par devis validé dépasse ce seuil (centimes)… */
  seuilCoutParDevisCents: z.number().int().min(0).max(10_000_000),
  /** … une fois qu'elle a reçu au moins ce nombre de leads. */
  minLeadsAvantCoupure: z.number().int().min(1).max(1000),
  /** Heure locale du rapport quotidien (SPEC : 7 h). */
  heureRapport: z.number().int().min(0).max(23),
  /** Pixel (jeu de données) qui reçoit les étapes du CRM par l'API Conversions. Vide : rien n'est envoyé. */
  pixelId: z.string().trim().regex(/^\d{0,25}$/, "Identifiant du pixel : chiffres seulement").default(""),
  /**
   * Phase 4d : autoriser l'application à écrire chez Meta APRÈS une décision humaine (mettre en
   * pause une pub, créer des pubs en pause, activer d'un clic). Désactivé par défaut.
   */
  ecritureMeta: z.boolean().default(false),
});

const NafEntrySchema = z.object({
  /** Code NAF rév. 2 ou son début : « 47 », « 47.7 », « 47.73Z ». */
  code: z
    .string()
    .trim()
    .regex(/^\d{2}(\.?\d{1,2}[A-Za-z]?)?$/, "Code NAF : au moins 2 chiffres (ex. 47, 47.7, 47.73Z)"),
  libelle: z.string().trim().min(1).max(80),
});

/** Activité lue telle quelle dans l'annuaire : code NAF complet (« 10.71C »), l'API ne cherche que sur le code exact. */
const ExactNafEntrySchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{2}\.\d{2}[A-Z]$/, "Code NAF complet, ex. 10.71C"),
  libelle: z.string().trim().min(1).max(80),
});

/**
 * Commerces et cabinets lus autour du dépôt (réglage `veille.commercesNaf`, modifiable dans
 * Réglages > Veille B2B) : des vitrines ou des locaux qui reçoivent du public, PAR ORDRE DE
 * PRIORITÉ (l'agent lit les premières activités d'abord).
 */
export const DEFAULT_COMMERCES_NAF: Array<z.infer<typeof ExactNafEntrySchema>> = [
  // D'abord les activités qui ont presque toujours un site avec une adresse (essai du 13 décembre).
  { code: "68.31Z", libelle: "Agences immobilières" },
  { code: "47.73Z", libelle: "Pharmacies" },
  { code: "47.78A", libelle: "Opticiens" },
  { code: "69.20Z", libelle: "Experts-comptables" },
  { code: "69.10Z", libelle: "Notaires et avocats" },
  { code: "75.00Z", libelle: "Vétérinaires" },
  { code: "86.23Z", libelle: "Cabinets dentaires" },
  { code: "66.22Z", libelle: "Agences d'assurances" },
  { code: "85.53Z", libelle: "Auto-écoles" },
  { code: "45.11Z", libelle: "Concessions automobiles" },
  { code: "55.10Z", libelle: "Hôtels" },
  { code: "79.11Z", libelle: "Agences de voyages" },
  { code: "93.13Z", libelle: "Salles de sport" },
  { code: "88.91A", libelle: "Crèches" },
  { code: "47.77Z", libelle: "Bijouteries" },
  { code: "96.02B", libelle: "Instituts de beauté" },
  { code: "96.02A", libelle: "Salons de coiffure" },
  { code: "47.76Z", libelle: "Fleuristes" },
  { code: "47.71Z", libelle: "Boutiques de vêtements" },
  { code: "47.72A", libelle: "Magasins de chaussures" },
  // Ensuite les commerces de bouche et la restauration : souvent sans site ni adresse publiée.
  { code: "10.71C", libelle: "Boulangeries" },
  { code: "10.71D", libelle: "Pâtisseries" },
  { code: "47.22Z", libelle: "Boucheries" },
  { code: "56.10A", libelle: "Restaurants" },
  { code: "56.10C", libelle: "Restauration rapide" },
  { code: "56.30Z", libelle: "Bars et cafés" },
  { code: "47.26Z", libelle: "Tabacs" },
];

/** Agent 5 (veille B2B) : filtres par le code après lecture de l'annuaire des entreprises. */
export const VeilleSettingsSchema = z.object({
  /** Activités recherchées (préfixes NAF) : la note du code monte. */
  nafCibles: z.array(NafEntrySchema).max(80),
  /** Activités écartées d'office (concurrents, holdings, location immobilière…) ; l'emportent sur les cibles. */
  nafExclus: z.array(NafEntrySchema).max(80),
  /** Écarter les sociétés sans salarié. Non par défaut : une boutique sans salarié a aussi une vitrine. */
  ecarterSansSalarie: z.boolean(),
  /**
   * Emails de prospection préparés par jour, au plus (5b-2). Protège la réputation de la boîte
   * d'envoi (une boîte neuve chez IONOS : 50 emails par heure la première semaine). 0 : coupé.
   * Facultatif en base (réglage enregistré avant le 13 décembre 2026) : 20 par défaut.
   */
  emailsProspectionParJour: z.number().int().min(0).max(100).default(20),
  /**
   * Relance d'un email de prospection parti sans réponse, ce nombre de jours après l'envoi
   * (brouillon dans « À valider »). 0 : aucune relance. Facultatif en base : 4 par défaut.
   */
  relanceProspectionJours: z.number().int().min(0).max(30).default(4),
  /** Dernier email, ce nombre de jours après la relance. 0 : pas de dernier email. 7 par défaut. */
  derniereProspectionJours: z.number().int().min(0).max(30).default(7),
  /**
   * Chaque jour ouvré, chercher l'email des prospects les mieux notés sur le site de l'entreprise
   * et préparer le brouillon (toujours validé dans « À valider »). Oui par défaut.
   */
  rechercheEmailAuto: z.boolean().default(true),
  /**
   * Commerces et cabinets déjà installés autour du dépôt (répertoire Sirene) ajoutés chaque jour
   * ouvré à la recherche d'email, quand il reste de la place après les syndics et les sociétés
   * nouvelles. 16 au plus (recherches web payantes) ; 0 : coupé. 10 par défaut.
   */
  commercesParJour: z.number().int().min(0).max(16).default(10),
  /**
   * Adresse qui reçoit une copie cachée de chaque email de prospection parti (premier email et
   * relances), telle que le destinataire l'a reçue. Vide : pas de copie.
   */
  copieProspection: z.union([z.literal(""), z.email().max(254)]).default(""),
  /**
   * Rayon de recherche des commerces autour du dépôt (km, 50 au plus). Un commerce de ce rayon
   * est gardé même au-delà du rayon de la zone desservie, sauf commune exclue. 20 par défaut.
   */
  commercesRayonKm: z.number().int().min(1).max(50).default(20),
  /** Activités lues pour ces commerces (codes NAF complets), par ordre de priorité. */
  commercesNaf: z.array(ExactNafEntrySchema).max(40).default(() => DEFAULT_COMMERCES_NAF.map((e) => ({ ...e }))),
});

export const SETTINGS_SCHEMAS = {
  societe: CompanySettingsSchema,
  agents: AgentsSettingsSchema,
  ia: AiSettingsSchema,
  collecte: CollecteSettingsSchema,
  horaires: HorairesSettingsSchema,
  notifications: NotificationsSettingsSchema,
  site: SiteSettingsSchema,
  devis: DevisSettingsSchema,
  offreBienvenue: OffreBienvenueSettingsSchema,
  contrat: ContratSettingsSchema,
  numerotation: NumerotationSettingsSchema,
  interventions: InterventionsSettingsSchema,
  remuneration: RemunerationSettingsSchema,
  publicite: PubliciteSettingsSchema,
  veille: VeilleSettingsSchema,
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
    adressePublique: "",
    telephone: "",
    email: "",
    siteWeb: "",
    couleurPrincipale: "#1c2b3a",
    lienAvisGoogle: "",
    assuranceRcPro: "",
    formeJuridique: "",
    rcs: "",
    directeurPublication: "",
    hebergeur: "",
    lienFicheGoogle: "",
    lienPagesJaunes: "",
    lienFacebook: "",
    lienInstagram: "",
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
      nombre_de_vitres: "quantity",
      frequence: "frequence",
    },
    alerteLeadNonTraiteMinutes: 30,
    validiteLienComplementJours: 14,
    formulairesMetaConsentementObligatoire: [],
    prestationsProposees: [...SERVICE_KEYS],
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
    alerteRappelActive: true,
    relancesRappelMinutes: [5, 15],
    whatsappModeleAlerte: "alerte_nouvelle_demande",
    whatsappModeleRelance: "relance_rappel",
    whatsappModeleNotification: "",
    whatsappLangue: "fr",
    assignerNouvellesDemandesA: [],
  },
  // Neutre : sans secteur, le site présente la ville et le département du dépôt.
  site: {
    nomZone: "",
    secteurs: [],
    afficherTarifs: false,
    whatsapp: "",
    devisSousHeures: 0,
    interventionWeekend: false,
    debutInterventions: null,
    afficherVideos: true,
  },
  // Points de départ (SPEC : plancher 26 €/h) ; TVA, équipe et crédit d'impôt à régler.
  devis: {
    tvaMode: "assujetti",
    tauxTvaParticulierBp: 2000,
    tauxTvaProBp: 2000,
    plancherHoraireCents: 2600,
    validiteJours: 30,
    seuilDeuxAgentsMinutes: 240,
    sapActif: false,
    sapNumeroDeclaration: "",
    sapCooperative: "",
    sapCooperativeLien: "",
    sapCooperativeTvaBp: 1000,
    sapAvanceImmediate: false,
    conditionsPaiement: "",
  },
  offreBienvenue: { active: false, remiseBp: 2000, du: null, au: null, lieux: ["maison"], libelle: "Offre de bienvenue, 1re intervention" },
  contrat: {
    dureeMois: 0,
    preavisJours: 30,
    delaiReportHeures: 48,
    garantie:
      "Zéro trace : si une trace subsiste, le client la signale dans les 48 heures qui suivent le passage ; le prestataire repasse gratuitement dans les 48 heures ouvrées.",
    mediateur: "",
    clausesSupplementaires: "",
  },
  numerotation: { prefixe: "D", annee: null, dernier: 0 },
  // Point de départ pour le lavage de vitres ; à adapter par le dirigeant.
  remuneration: { active: false, tauxBp: 1000, seuilGrosChantierCents: 200_00, tauxGrosChantierBp: 1300 },
  interventions: {
    checklist: [
      "Protéger les sols et le mobilier",
      "Vitres : côté intérieur",
      "Vitres : côté extérieur",
      "Cadres, rebords et joints",
      "Tour de contrôle avec le client",
    ],
    dureeParDefautMinutes: 120,
  },
  // Points de départ prudents, à régler par le dirigeant (Réglages > Publicité).
  publicite: {
    compteId: "",
    plafondJourCents: 3_000,
    seuilDepenseJourCents: 4_000,
    seuilCoutParDevisCents: 8_000,
    minLeadsAvantCoupure: 10,
    heureRapport: 7,
    pixelId: "",
    ecritureMeta: false,
  },
  // Points de départ pour le lavage de vitres (NAF rév. 2) ; à adapter dans Réglages > Veille.
  veille: {
    nafCibles: [
      { code: "10.71", libelle: "Boulangeries et pâtisseries" },
      { code: "47", libelle: "Commerce de détail (vitrines)" },
      { code: "45.1", libelle: "Commerce automobile (showrooms)" },
      { code: "55", libelle: "Hébergement" },
      { code: "56", libelle: "Restauration" },
      { code: "64.1", libelle: "Banques" },
      { code: "66.22", libelle: "Agents et courtiers d'assurances" },
      { code: "68.31", libelle: "Agences immobilières" },
      { code: "68.32", libelle: "Syndics et administration de biens" },
      { code: "69", libelle: "Avocats, notaires, comptables" },
      { code: "71.1", libelle: "Architectes et bureaux d'études" },
      { code: "75", libelle: "Vétérinaires" },
      { code: "79", libelle: "Agences de voyages" },
      { code: "85.53", libelle: "Auto-écoles" },
      { code: "86.2", libelle: "Cabinets médicaux et dentaires" },
      { code: "86.9", libelle: "Paramédical et laboratoires" },
      { code: "87", libelle: "Établissements médico-sociaux" },
      { code: "88.91", libelle: "Crèches" },
      { code: "93.1", libelle: "Salles de sport" },
      { code: "96.02", libelle: "Coiffure et instituts de beauté" },
    ],
    nafExclus: [
      { code: "81.2", libelle: "Entreprises de nettoyage (concurrents)" },
      { code: "47.8", libelle: "Commerce sur les marchés" },
      { code: "47.9", libelle: "Vente à distance et hors magasin" },
      { code: "64.2", libelle: "Holdings" },
      { code: "70.1", libelle: "Sièges sociaux" },
      { code: "68.2", libelle: "Location de biens immobiliers (SCI)" },
      { code: "43", libelle: "Artisans du bâtiment" },
      { code: "49", libelle: "Transport terrestre" },
      { code: "62", libelle: "Informatique" },
    ],
    ecarterSansSalarie: false,
    emailsProspectionParJour: 20,
    relanceProspectionJours: 4,
    derniereProspectionJours: 7,
    rechercheEmailAuto: true,
    commercesParJour: 10,
    commercesRayonKm: 20,
    copieProspection: "",
    commercesNaf: DEFAULT_COMMERCES_NAF,
  },
};
