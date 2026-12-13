/**
 * Contenu de la politique de confidentialité (PROJET).
 *
 * Données structurées rendues par page.tsx et vérifiées par policy.test.ts.
 * L'identité de la société vient des réglages en base (voir identity.ts) ; les
 * durées et bases légales ci-dessous sont un projet À FAIRE RELIRE par un
 * professionnel (avocat ou DPO) avant la mise en production. La liste des
 * sous-traitants doit rester alignée avec docs/sous-traitants.md.
 */

export const POLICY_DRAFT_NOTICE =
  "Projet — à faire relire par un professionnel (avocat ou délégué à la protection des données) avant toute mise en ligne en production.";

export const POLICY_UPDATED_AT = "9 novembre 2026";

export type DataCategory = { label: string; detail: string };

export const DATA_CATEGORIES: readonly DataCategory[] = [
  { label: "Identité", detail: "prénom, nom ; pour les professionnels, raison sociale et SIRET." },
  { label: "Coordonnées", detail: "adresse email et numéro de téléphone." },
  {
    label: "Lieu d'intervention",
    detail:
      "adresse ou code postal, commune, coordonnées géographiques calculées à partir de l'adresse et distance à notre dépôt.",
  },
  {
    label: "Détails de la demande",
    detail:
      "service souhaité, type de bien, surface, nombre et type de vitres, côtés, hauteur, fréquence, niveau de salissure, date souhaitée, étage et ascenseur, photos facultatives, message libre.",
  },
  {
    label: "Consentement",
    detail: "date, texte exact de la case cochée et canal (formulaire du site ou formulaire Facebook/Instagram).",
  },
  {
    label: "Suivi commercial",
    detail: "historique des échanges et des étapes, devis, interventions, motif d'un refus ou d'une perte.",
  },
  {
    label: "Origine publicitaire",
    detail:
      "identifiants de la campagne et de la publicité Meta ayant conduit à la demande (aucun profil publicitaire n'est constitué).",
  },
  {
    label: "Origine de la visite sur ce site",
    detail:
      "page où le formulaire a été rempli, première page vue pendant la visite, nom de la campagne s'il figure dans le lien (paramètres « utm »), nom du site d'où vous venez (par exemple un moteur de recherche), et le seul fait d'arriver par une publicité Google, Meta ou Microsoft (jamais l'identifiant du clic). Rien n'est enregistré sur votre appareil pour cela : ces informations ne sont transmises qu'avec votre demande.",
  },
];

export const DATA_SOURCES: readonly string[] = [
  "le formulaire de demande de ce site ;",
  "les formulaires instantanés des publicités Facebook et Instagram (Meta) ;",
  "nos échanges avec vous (email, SMS, téléphone) ;",
  "pour les professionnels uniquement : des sources publiques officielles (BODACC, BOAMP, registre national des copropriétés, permis de construire, annuaire des entreprises).",
];

export type Purpose = { purpose: string; legalBasis: string };

export const PURPOSES: readonly Purpose[] = [
  {
    purpose:
      "Traiter votre demande : enregistrement, vérification de la zone d'intervention, questions complémentaires, préparation du devis.",
    legalBasis: "Mesures précontractuelles prises à votre demande (art. 6.1.b du RGPD).",
  },
  {
    purpose: "Vous recontacter par téléphone, SMS ou email au sujet de votre demande et relancer un devis resté sans réponse.",
    legalBasis:
      "Votre consentement, donné en cochant la case du formulaire (art. 6.1.a), retirable à tout moment ; mesures précontractuelles.",
  },
  {
    purpose: "Réaliser et suivre l'intervention : planning, check-list, photos avant/après, suivi de la qualité.",
    legalBasis: "Exécution du contrat (art. 6.1.b).",
  },
  {
    purpose:
      "Vous demander un avis après l'intervention : le même message est envoyé à tous les clients, sans contrepartie.",
    legalBasis: "Intérêt légitime à mesurer la qualité du service (art. 6.1.f) ; opposition possible à tout moment.",
  },
  {
    purpose: "Réutiliser des photos avant/après de votre intervention dans nos communications.",
    legalBasis: "Votre accord exprès, recueilli séparément (art. 6.1.a).",
  },
  {
    purpose:
      "Prospection des professionnels par email (entreprises, commerces, syndics), repérés dans des sources publiques officielles (registre national des copropriétés, BODACC, annuaire des entreprises). L'adresse est celle que l'entreprise publie elle-même sur son site, relevée par notre outil ou par une personne de l'équipe ; chaque email est relu et validé par une personne de l'équipe avant de partir.",
    legalBasis:
      "Intérêt légitime (art. 6.1.f) : message en rapport avec la profession du destinataire, désinscription en un clic, jamais d'envoi aux entreprises opposées à la prospection commerciale."
  },
  {
    purpose:
      "Mesurer l'efficacité de nos publicités : indiquer à Meta l'étape atteinte par une demande issue d'une publicité (qualifiée, devis validé, signée).",
    legalBasis:
      "Intérêt légitime (art. 6.1.f). Sur ce site, aucun traceur publicitaire n'est déposé sans votre consentement.",
  },
  {
    purpose:
      "Savoir comment vous nous avez trouvés (moteur de recherche, campagne, page du site) pour mieux orienter notre communication.",
    legalBasis:
      "Intérêt légitime (art. 6.1.f) : données limitées à l'origine de la visite, transmises avec votre demande, rien n'est enregistré sur votre appareil.",
  },
  {
    purpose: "Sécurité du service, prévention des abus et détection des erreurs techniques.",
    legalBasis: "Intérêt légitime (art. 6.1.f).",
  },
  {
    purpose: "Respect de nos obligations légales (comptabilité, réponses aux autorités).",
    legalBasis: "Obligation légale (art. 6.1.c).",
  },
];

export type Retention = { category: string; duration: string };

export const RETENTION: readonly Retention[] = [
  {
    category: "Demande restée sans suite (prospect)",
    duration: "3 ans à compter du dernier contact, puis suppression automatique (purge mensuelle).",
  },
  {
    category: "Client (devis signé, intervention réalisée)",
    duration:
      "Pendant la relation commerciale, puis 3 ans à compter du dernier contact. Ensuite, vos nom, coordonnées, adresse, messages et photos sont effacés ; seuls le numéro et les montants du devis sont gardés, sans rien qui permette de vous identifier.",
  },
  {
    category: "Devis acceptés et pièces comptables",
    duration: "10 ans (obligation comptable), dans notre logiciel de facturation.",
  },
  {
    category: "Preuve du consentement",
    duration: "Aussi longtemps que les données qu'il couvre, puis en archive le temps de la prescription légale (à valider).",
  },
  {
    category: "Liste d'opposition (email ou téléphone, sous forme hachée)",
    duration: "Au moins 3 ans, et tant que nécessaire pour respecter votre opposition.",
  },
  {
    category: "Photos d'intervention",
    duration: "Le temps du suivi de l'intervention ; pour les photos réutilisées, jusqu'au retrait de votre accord.",
  },
  {
    category: "Journaux techniques (journal des agents, suivi des erreurs)",
    duration: "12 mois.",
  },
  {
    category: "Candidatures d'emploi et messages indésirables reçus via le formulaire",
    duration: "Non traités comme des demandes ; supprimés automatiquement un mois après leur classement.",
  },
];

export type Subprocessor = {
  name: string;
  role: string;
  data: string;
  location: string;
};

/**
 * Sous-traitants et destinataires techniques. Régions et garanties à vérifier
 * auprès de chaque prestataire (voir docs/sous-traitants.md).
 */
export const SUBPROCESSORS: readonly Subprocessor[] = [
  {
    name: "Supabase",
    role: "Base de données, authentification de l'équipe, stockage des photos",
    data: "Ensemble des données de la demande et du suivi",
    location: "Union européenne (région choisie à la création du projet)",
  },
  {
    name: "Vercel",
    role: "Hébergement de l'application",
    data: "Données transmises lors de l'utilisation du site",
    location: "Fonctions exécutées dans l'UE ; réseau de diffusion mondial ; société américaine",
  },
  {
    name: "Inngest",
    role: "Orchestration des tâches automatiques (relances, files d'attente)",
    data: "Identifiants techniques des demandes, sans coordonnées",
    location: "États-Unis (à vérifier)",
  },
  {
    name: "Anthropic",
    role: "Modèle d'intelligence artificielle (lecture des demandes, aide à la rédaction)",
    data: "Contenu de la demande, sans email ni téléphone complets",
    location: "États-Unis",
  },
  {
    name: "Meta Platforms Ireland",
    role: "Formulaires instantanés Facebook et Instagram, mesure des publicités",
    data: "Réponses au formulaire Meta ; étape atteinte par la demande",
    location: "Irlande (UE) ; transferts possibles vers les États-Unis",
  },
  {
    name: "Resend",
    role: "Envoi des emails",
    data: "Adresse email et contenu du message",
    location: "Envoi depuis l'UE (Irlande) ; données du compte aux États-Unis",
  },
  {
    name: "IONOS",
    role: "Boîte email de la société : réponses des clients, emails de prospection aux professionnels",
    data: "Adresse email et contenu du message",
    location: "Union européenne",
  },
  {
    name: "Brevo",
    role: "Envoi des SMS",
    data: "Numéro de téléphone et contenu du SMS",
    location: "France / Union européenne",
  },
  {
    name: "Meta Platforms Ireland (WhatsApp Business)",
    role: "Alerte interne à l'équipe : nouvelle demande à rappeler",
    data: "Prénom, prestation, commune et lien vers la fiche uniquement (jamais le téléphone, l'email ni l'adresse)",
    location: "Irlande (UE) ; transferts possibles vers les États-Unis",
  },
  {
    name: "Telegram",
    role: "Notifications internes à l'équipe",
    data: "Prénom, service, commune, montant et lien uniquement (jamais le téléphone ni l'adresse)",
    location: "Hors UE (à vérifier)",
  },
  {
    name: "Sentry",
    role: "Suivi des erreurs techniques",
    data: "Messages d'erreur, avec emails et téléphones masqués",
    location: "Union européenne (Francfort) si l'organisation est créée dans la région UE",
  },
];

export const RIGHTS: readonly { right: string; detail: string }[] = [
  { right: "Accès", detail: "obtenir la confirmation que nous traitons vos données et en recevoir une copie." },
  { right: "Rectification", detail: "faire corriger une donnée inexacte ou incomplète." },
  { right: "Effacement", detail: "obtenir la suppression de vos données, sauf obligation légale de conservation." },
  {
    right: "Opposition",
    detail: "vous opposer à tout moment aux relances, demandes d'avis et à la prospection, sans avoir à vous justifier.",
  },
  { right: "Limitation", detail: "faire geler l'utilisation de vos données le temps d'une vérification." },
  { right: "Portabilité", detail: "recevoir les données que vous nous avez fournies dans un format courant." },
  { right: "Retrait du consentement", detail: "à tout moment, sans remettre en cause les traitements déjà réalisés." },
  {
    right: "Directives après le décès",
    detail: "définir le sort de vos données après votre décès (loi Informatique et Libertés).",
  },
];
