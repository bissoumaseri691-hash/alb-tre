/**
 * Formulaires publics de l'agent 1 — éléments partagés entre le serveur et le navigateur :
 * noms de champs, listes de choix, libellés, limites des photos, état renvoyé au formulaire.
 *
 * AUCUNE dépendance serveur ici (ni base, ni `node:crypto`) : c'est le seul fichier de
 * `lib/forms` qu'un composant client importe (`@/lib/forms/shared`).
 */
import {
  QUOTE_FIELDS,
  SERVICES,
  SERVICE_KEYS,
  SOILING_LEVELS,
  SOILING_LEVEL_LABELS,
  type ContactType,
  type QuoteField,
  type ServiceKey,
  type SoilingLevel,
  type WindowItem,
} from "@/lib/domain";
import { PHOTO_CONSTRAINTS, validatePhotoFiles, type PhotoValidation } from "@/lib/storage/photos";

// ---------------------------------------------------------------------------
// Listes de choix
// ---------------------------------------------------------------------------

/** Choix « je ne sais pas » de la liste des prestations : la prestation reste à déterminer. */
export const OTHER_SERVICE = "autre";
export const OTHER_SERVICE_LABEL = "Autre / je ne sais pas";

export type ServiceChoice = ServiceKey | typeof OTHER_SERVICE;

/**
 * Vrai pour une clé du catalogue. Contrôle sur les clés PROPRES du catalogue : une valeur
 * comme « toString » (héritée du prototype) n'est pas une prestation.
 */
export function isCatalogService(value: unknown): value is ServiceKey {
  return typeof value === "string" && (SERVICE_KEYS as readonly string[]).includes(value);
}

export const SERVICE_OPTIONS: ReadonlyArray<{ value: ServiceChoice; label: string }> = [
  ...SERVICE_KEYS.map((key) => ({ value: key, label: SERVICES[key].label })),
  { value: OTHER_SERVICE, label: OTHER_SERVICE_LABEL },
];

/**
 * Choix de prestation proposés au public : seulement les prestations que la société propose
 * (réglage `collecte.prestationsProposees`), dans l'ordre du catalogue, puis « Autre ».
 */
export function serviceOptionsFor(offered: readonly string[]): ReadonlyArray<{ value: ServiceChoice; label: string }> {
  return SERVICE_OPTIONS.filter((o) => o.value === OTHER_SERVICE || offered.includes(o.value));
}

export const CLIENT_TYPE_LABELS: Record<ContactType, string> = {
  particulier: "Particulier",
  pro: "Professionnel",
};

export const CLIENT_TYPE_OPTIONS: ReadonlyArray<{ value: ContactType; label: string }> = [
  { value: "particulier", label: CLIENT_TYPE_LABELS.particulier },
  { value: "pro", label: CLIENT_TYPE_LABELS.pro },
];

/** Courte description de chaque niveau de salissure, pour aider la personne à choisir. */
export const SOILING_LEVEL_DESCRIPTIONS: Record<SoilingLevel, string> = {
  leger: "Lieu entretenu régulièrement, un peu de poussière, peu de traces.",
  standard: "Salissures habituelles d'un lieu occupé : traces, calcaire, graisse en cuisine.",
  tres_sale: "Encrassement important : taches incrustées, graisse épaisse, lieu resté longtemps sans entretien.",
};

export const SOILING_OPTIONS: ReadonlyArray<{ value: SoilingLevel; label: string; description: string }> =
  SOILING_LEVELS.map((level) => ({
    value: level,
    label: SOILING_LEVEL_LABELS[level],
    description: SOILING_LEVEL_DESCRIPTIONS[level],
  }));

export const YES_VALUE = "oui";
export const NO_VALUE = "non";
export const YES_NO_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: YES_VALUE, label: "Oui" },
  { value: NO_VALUE, label: "Non" },
];

/** Réponses possibles quand la personne n'a pas de date précise (mini-formulaire de complément). */
export const DATE_FLEX_LABELS = {
  des_que_possible: "Dès que possible",
  flexible: "Pas de date précise",
} as const;
export type DateFlexChoice = keyof typeof DATE_FLEX_LABELS;
export const DATE_FLEX_OPTIONS: ReadonlyArray<{ value: DateFlexChoice; label: string }> = [
  { value: "des_que_possible", label: DATE_FLEX_LABELS.des_que_possible },
  { value: "flexible", label: DATE_FLEX_LABELS.flexible },
];

/** Délai souhaité (formulaire vitres du site) : une date précise, ou une formulation. */
export const TIMING_LABELS = {
  des_que_possible: "Dès que possible",
  sous_15_jours: "Dans les 15 jours",
  dans_le_mois: "Dans le mois",
  pas_presse: "Pas pressé",
  date: "À une date précise",
} as const;
export type TimingChoice = keyof typeof TIMING_LABELS;
export const TIMING_OPTIONS: ReadonlyArray<{ value: TimingChoice; label: string }> = (
  Object.keys(TIMING_LABELS) as TimingChoice[]
).map((value) => ({ value, label: TIMING_LABELS[value] }));

// ---------------------------------------------------------------------------
// Formulaire vitres du site (accueil, pages de prestations et de communes)
// ---------------------------------------------------------------------------

/** Champ du nombre de vitres de chaque type (attribut `name`). */
export const WINDOW_COUNT_FIELDS = {
  fenetres: "countWindows",
  portesFenetres: "countFrenchWindows",
  baies: "countBayWindows",
  fenetresToit: "countRoofWindows",
  vitrines: "countShopWindows",
  portesVitrees: "countGlassDoors",
  entrees: "countEntrances",
} as const satisfies Record<WindowItem, string>;

/** Champ de chaque option (case à cocher, valeur `YES_VALUE`). */
export const WINDOW_EXTRA_FIELDS = {
  veranda: "extraVeranda",
  petitsCarreaux: "extraSmallPanes",
  encadrements: "extraFrames",
  finDeChantier: "extraAfterWorks",
} as const;

/** Champs propres au formulaire vitres. Absents du formulaire complet (/demande). */
export const WINDOW_FORM_FIELDS = [
  "windowPlace",
  ...Object.values(WINDOW_COUNT_FIELDS),
  "windowSides",
  "windowHeight",
  "windowLastCleaned",
  "windowFrequency",
  ...Object.values(WINDOW_EXTRA_FIELDS),
  "windowVeranda",
  "timing",
] as const;
export type WindowFormField = (typeof WINDOW_FORM_FIELDS)[number];

export function isWindowFormField(value: unknown): value is WindowFormField {
  return typeof value === "string" && (WINDOW_FORM_FIELDS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Formulaire du site (/demande)
// ---------------------------------------------------------------------------

/** Champs texte du formulaire (attribut `name` de chaque champ). */
export const DEMANDE_TEXT_FIELDS = [
  "clientType",
  "firstName",
  "lastName",
  "companyName",
  "email",
  "phone",
  "address",
  "postcode",
  "city",
  "floor",
  "hasElevator",
  "service",
  "surfaceM2",
  "quantity",
  "soilingLevel",
  "desiredDate",
  "message",
  "consent",
  ...WINDOW_FORM_FIELDS,
] as const;
export type DemandeTextField = (typeof DEMANDE_TEXT_FIELDS)[number];

/**
 * Champs cachés de l'origine de la demande (page du formulaire, page d'arrivée avec ses
 * paramètres de campagne, site d'origine) : remplis dans le navigateur, minimisés par le serveur
 * (`parseLeadOrigin`, src/lib/crm/origin.ts). Hors des réponses du formulaire.
 */
export const ORIGIN_FIELDS = { page: "originPage", landing: "originLanding", referrer: "originReferrer" } as const;

/** Champ des fichiers photo. */
export const PHOTOS_FIELD = "photos";
/** Champ caché portant le jeton signé du formulaire (anti-spam, idempotence). */
export const FORM_TOKEN_FIELD = "formToken";
/**
 * Pot de miel : champ invisible pour une personne, que les robots remplissent. Son nom ne
 * correspond à aucune catégorie de remplissage automatique des navigateurs.
 */
export const HONEYPOT_FIELD = "sujet_interne";
/** Valeur envoyée par la case de consentement cochée. */
export const CONSENT_VALUE = "oui";

export type DemandeField = DemandeTextField | typeof PHOTOS_FIELD;

/** Ordre d'affichage des champs (résumé des erreurs en tête de formulaire). */
export const DEMANDE_FIELDS: readonly DemandeField[] = [
  ...WINDOW_FORM_FIELDS,
  "clientType",
  "firstName",
  "lastName",
  "companyName",
  "email",
  "phone",
  "address",
  "postcode",
  "city",
  "floor",
  "hasElevator",
  "service",
  "surfaceM2",
  "quantity",
  "soilingLevel",
  "desiredDate",
  "message",
  "photos",
  "consent",
];

export const DEMANDE_FIELD_LABELS: Record<DemandeField, string> = {
  clientType: "Vous êtes",
  firstName: "Prénom",
  lastName: "Nom",
  companyName: "Société",
  email: "Adresse email",
  phone: "Téléphone",
  address: "Adresse du lieu à nettoyer",
  postcode: "Code postal",
  city: "Ville",
  floor: "Étage",
  hasElevator: "Ascenseur",
  service: "Prestation souhaitée",
  surfaceM2: "Surface (m²)",
  quantity: "Quantité",
  soilingLevel: "Niveau de salissure",
  desiredDate: "Date souhaitée",
  message: "Précisions utiles",
  photos: "Photos",
  consent: "Accord pour être recontacté",
  windowPlace: "Type de lieu",
  countWindows: "Fenêtres",
  countFrenchWindows: "Portes-fenêtres",
  countBayWindows: "Baies vitrées",
  countRoofWindows: "Fenêtres de toit",
  countShopWindows: "Vitrines",
  countGlassDoors: "Portes vitrées",
  countEntrances: "Entrées (halls)",
  windowSides: "Côtés à nettoyer",
  windowHeight: "Hauteur",
  windowLastCleaned: "Dernier nettoyage",
  windowFrequency: "Fréquence",
  extraVeranda: "Véranda",
  extraSmallPanes: "Petits carreaux",
  extraFrames: "Rails et encadrements très encrassés",
  extraAfterWorks: "Après des travaux",
  windowVeranda: "Toit de la véranda",
  timing: "Délai souhaité",
};

export function isDemandeField(value: unknown): value is DemandeField {
  return typeof value === "string" && (DEMANDE_FIELDS as readonly string[]).includes(value);
}

/** Valeurs saisies, telles quelles (chaînes) : renvoyées au formulaire en cas d'erreur. */
export type DemandeValues = Partial<Record<DemandeTextField, string>>;
export type DemandeFieldErrors = Partial<Record<DemandeField, string>>;

/** État du formulaire du site, échangé entre l'action serveur et le composant client. */
export type DemandeFormState = {
  status: "initial" | "erreur";
  /** Message général (formulaire expiré, erreur technique, champs à corriger…). */
  message: string | null;
  fieldErrors: DemandeFieldErrors;
  values: DemandeValues;
  /** Jeton à renvoyer au prochain envoi (inchangé, ou renouvelé s'il a expiré). */
  formToken: string;
  /** Texte exact de la case de consentement (réglage `collecte.texteConsentementSite`). */
  consentText: string;
};

export function initialDemandeFormState(p: { formToken: string; consentText: string }): DemandeFormState {
  return { status: "initial", message: null, fieldErrors: {}, values: {}, formToken: p.formToken, consentText: p.consentText };
}

/**
 * Sur le formulaire du site, la surface et la quantité ne sont proposées que si la prestation
 * choisie s'en sert pour le chiffrage (catalogue `SERVICES`). Prestation non choisie ou
 * « Autre » : tout est proposé.
 */
export function isFieldRelevantForService(service: string | null | undefined, field: QuoteField): boolean {
  if (!isCatalogService(service)) return true;
  return (SERVICES[service].required as readonly QuoteField[]).includes(field);
}

// ---------------------------------------------------------------------------
// Photos
// ---------------------------------------------------------------------------

/**
 * Taille totale maximale des photos d'un envoi. Les photos transitent par l'action serveur :
 * la requête entière doit rester sous la limite de l'hébergeur (Vercel : 4,5 Mo par requête)
 * et sous `experimental.serverActions.bodySizeLimit` de next.config.ts (voir
 * SITE_FORM_BODY_SIZE_LIMIT). À relever seulement avec ces deux limites.
 */
export const SITE_FORM_PHOTOS_MAX_TOTAL_BYTES = 4 * 1024 * 1024;

/**
 * Valeur attendue pour `experimental.serverActions.bodySizeLimit` (next.config.ts) : la limite
 * par défaut de Next.js (1 Mo) refuserait tout envoi dont les photos dépassent environ 1 Mo.
 */
export const SITE_FORM_BODY_SIZE_LIMIT = "5mb";

function megabytes(bytes: number): string {
  return String(Math.round((bytes / (1024 * 1024)) * 10) / 10).replace(".", ",");
}

/** Consigne affichée sous le champ des photos (dérivée des limites réelles). */
export function describePhotoLimits(): string {
  return `${PHOTO_CONSTRAINTS.maxCount} photos au maximum (JPEG, PNG, WebP ou HEIC), réduites automatiquement avant l'envoi.`;
}

/** Types de fichiers proposés par le sélecteur de photos. */
export const PHOTO_ACCEPT = PHOTO_CONSTRAINTS.mimeTypes.join(",");

/**
 * Contrôle rapide de la sélection (nombre, taille de chaque photo, type annoncé, taille totale),
 * utilisable dans le navigateur avant l'envoi. Le serveur refait ce contrôle et vérifie en plus
 * les octets réels de chaque fichier.
 */
export function checkPhotoSelection(files: File[]): PhotoValidation {
  const basic = validatePhotoFiles(files);
  if (!basic.ok) return basic;
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > SITE_FORM_PHOTOS_MAX_TOTAL_BYTES) {
    return {
      ok: false,
      error: `Vos photos dépassent ${megabytes(SITE_FORM_PHOTOS_MAX_TOTAL_BYTES)} Mo au total : retirez-en une ou plusieurs (vous pourrez nous les transmettre ensuite).`,
    };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Mini-formulaire de complément (/completer/<jeton>)
// ---------------------------------------------------------------------------

/** Champs du mini-formulaire (attribut `name`). */
export const COMPLEMENT_FIELDS = [
  "service",
  "address",
  "postcode",
  "city",
  "surfaceM2",
  "quantity",
  "soilingLevel",
  "desiredDate",
  "desiredDateFlex",
  "floor",
  "hasElevator",
] as const;
export type ComplementField = (typeof COMPLEMENT_FIELDS)[number];

/** Champ caché portant le jeton signé du lien. */
export const COMPLEMENT_TOKEN_FIELD = "token";

/** Champs du formulaire correspondant à chaque information de chiffrage (`QuoteField`). */
export const COMPLEMENT_INPUTS: Record<QuoteField, readonly ComplementField[]> = {
  service: ["service"],
  localisation: ["address", "postcode", "city"],
  surface_m2: ["surfaceM2"],
  quantite: ["quantity"],
  niveau_salissure: ["soilingLevel"],
  date_souhaitee: ["desiredDate", "desiredDateFlex"],
  etage_ascenseur: ["floor", "hasElevator"],
};

export const COMPLEMENT_FIELD_LABELS: Record<ComplementField, string> = {
  service: "Prestation souhaitée",
  address: "Adresse du lieu à nettoyer",
  postcode: "Code postal",
  city: "Ville",
  surfaceM2: "Surface (m²)",
  quantity: "Quantité",
  soilingLevel: "Niveau de salissure",
  desiredDate: "Date souhaitée",
  desiredDateFlex: "Sans date précise",
  floor: "Étage",
  hasElevator: "Ascenseur",
};

export function isComplementField(value: unknown): value is ComplementField {
  return typeof value === "string" && (COMPLEMENT_FIELDS as readonly string[]).includes(value);
}

/** Informations de chiffrage dont le besoin dépend de la prestation (catalogue `SERVICES`). */
export const SERVICE_DEPENDENT_FIELDS = ["surface_m2", "quantite", "niveau_salissure"] as const;
export type ServiceDependentField = (typeof SERVICE_DEPENDENT_FIELDS)[number];

function isServiceDependent(field: QuoteField): field is ServiceDependentField {
  return (SERVICE_DEPENDENT_FIELDS as readonly string[]).includes(field);
}

export type ComplementValues = Partial<Record<ComplementField, string>>;
export type ComplementFieldErrors = Partial<Record<ComplementField, string>>;

/** Ce que le mini-formulaire doit demander pour une demande « à compléter ». */
export type ComplementView = {
  /** Informations demandées par l'agent (`leads.missing_fields`), dans l'ordre du catalogue. */
  missing: QuoteField[];
  /**
   * Quand la prestation elle-même est demandée : informations propres à une prestation, encore
   * inconnues, à demander seulement si la prestation CHOISIE les exige. Vide sinon.
   */
  serviceDependent: ServiceDependentField[];
  /** Valeurs déjà connues des champs proposés (préremplissage). */
  values: ComplementValues;
  /** Libellé de la prestation déjà connue (rappel en tête de page), sinon null. */
  serviceLabel: string | null;
  /** Formulation de date déjà donnée par la personne (« fin du mois »), sinon null. */
  desiredDateText: string | null;
};

export type ComplementPlan = {
  /** Informations affichées pour la prestation sélectionnée. */
  shown: QuoteField[];
  /** Parmi elles, celles qui sont obligatoires. */
  required: QuoteField[];
};

/** Toutes les informations que le mini-formulaire peut être amené à demander. */
export function complementCandidates(view: Pick<ComplementView, "missing" | "serviceDependent">): QuoteField[] {
  return QUOTE_FIELDS.filter(
    (field) => view.missing.includes(field) || (isServiceDependent(field) && view.serviceDependent.includes(field)),
  );
}

/**
 * Informations à afficher et à exiger selon la prestation sélectionnée. Même règle dans le
 * navigateur (affichage) et sur le serveur (validation) :
 * - une information demandée par l'agent est obligatoire ;
 * - si la prestation est demandée ET qu'une prestation du catalogue est choisie, c'est le
 *   catalogue qui dit lesquelles de la surface, de la quantité et du niveau de salissure sont
 *   nécessaires (celles déjà connues ne sont jamais redemandées) ;
 * - prestation non choisie ou « Autre » : seules les informations demandées par l'agent.
 */
export function planComplementFields(
  view: Pick<ComplementView, "missing" | "serviceDependent">,
  selectedService: string | null | undefined,
): ComplementPlan {
  const catalogService = view.missing.includes("service") && isCatalogService(selectedService) ? selectedService : null;
  const shown: QuoteField[] = [];
  for (const field of complementCandidates(view)) {
    if (isServiceDependent(field) && catalogService) {
      if ((SERVICES[catalogService].required as readonly QuoteField[]).includes(field)) shown.push(field);
    } else if (view.missing.includes(field)) {
      shown.push(field);
    }
  }
  return { shown, required: [...shown] };
}

/**
 * État du mini-formulaire, échangé entre l'action serveur et le composant client.
 * `envoye` : complément enregistré ; `lien_invalide` / `deja_complete` : plus rien à remplir.
 */
export type ComplementFormState = {
  status: "initial" | "erreur" | "envoye" | "lien_invalide" | "deja_complete";
  message: string | null;
  fieldErrors: ComplementFieldErrors;
  values: ComplementValues;
};

export function initialComplementFormState(values: ComplementValues): ComplementFormState {
  return { status: "initial", message: null, fieldErrors: {}, values };
}
