/**
 * Formulaire de demande du site (/demande) — logique serveur, sans dépendance à Next.js.
 *
 * Enchaînement de `submitDemande` :
 * 1. pot de miel rempli → envoi ignoré sans rien enregistrer (le robot croit avoir réussi) ;
 * 2. jeton du formulaire vérifié (signé, émis à l'affichage, valable 24 h, au moins 3 secondes
 *    entre l'affichage et l'envoi) ; son identifiant sert de référence source idempotente
 *    (« site-<id> ») : un double envoi ne crée qu'une demande ;
 * 3. champs validés (messages en français, valeurs saisies renvoyées en cas d'erreur) ;
 * 4. photos contrôlées puis déposées ; stockage indisponible → demande acceptée sans photos ;
 * 5. demande écrite en base (`ingestIncomingLead`), PUIS événement « demande reçue » émis.
 *    Un échec d'émission ne perd rien : la demande est en base et le filet de sécurité de
 *    l'agent 1 la reprend.
 *
 * Jamais de prix, de délai ni de disponibilité dans les messages de ce module.
 */
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbOrTx } from "@/db/types";
import { findLeadBySourceRef, ingestIncomingLead, type IncomingLead, type KnownLeadFields, type LeadOrigin } from "@/lib/crm";
import { createSignedToken, verifySignedToken } from "@/lib/messaging/tokens";
import {
  WINDOW_EXTRAS_BY_PLACE,
  WINDOW_FREQUENCIES,
  WINDOW_HEIGHTS,
  WINDOW_ITEMS_BY_PLACE,
  WINDOW_LAST_CLEANED,
  WINDOW_LAST_CLEANED_SOILING,
  WINDOW_PLACES,
  WINDOW_PLACE_SERVICE,
  WINDOW_SIDES,
  WINDOW_VERANDAS,
  describeWindowDetails,
  isWindowPlace,
  isWindowService,
  windowPaneCount,
  type WindowDetails,
} from "@/lib/domain";
import { getSetting, withCompanyName } from "@/lib/settings";
import { PhotoValidationError } from "@/lib/storage/photos";
import {
  FIELD_MESSAGES,
  collectFieldErrors,
  fail,
  optionalField,
  parseBlock,
  parseChecked,
  parseChoice,
  parseClientType,
  parseDesiredDateValue,
  parseEmail,
  parseFloorValue,
  parseLine,
  parsePhone,
  parsePostcode,
  parseQuantityValue,
  parseServiceChoice,
  parseSoilingLevel,
  parseSurface,
  parseWindowCount,
  parseYesNo,
  rawField,
  requiredField,
} from "./fields";
import {
  CONSENT_VALUE,
  DEMANDE_TEXT_FIELDS,
  TIMING_LABELS,
  WINDOW_COUNT_FIELDS,
  WINDOW_EXTRA_FIELDS,
  checkPhotoSelection,
  isCatalogService,
  isDemandeField,
  isFieldRelevantForService,
  isWindowFormField,
  type DemandeFieldErrors,
  type DemandeTextField,
  type DemandeValues,
  type TimingChoice,
} from "./shared";

// ---------------------------------------------------------------------------
// Jeton du formulaire (anti-robot et idempotence)
// ---------------------------------------------------------------------------

const DEMANDE_TOKEN_PURPOSE = "demande";
/** Une personne met plus de 3 secondes à remplir le formulaire ; un robot, non. */
export const DEMANDE_MIN_FILL_SECONDS = 3;
/** Au-delà de 24 h, le formulaire affiché est considéré comme expiré. */
export const DEMANDE_TOKEN_TTL_SECONDS = 24 * 60 * 60;

const DemandeTokenPayloadSchema = z.object({
  p: z.literal(DEMANDE_TOKEN_PURPOSE),
  i: z.uuid(),
  t: z.number().int().nonnegative(),
  c: z.string().min(1).max(64),
});

/**
 * Empreinte du texte de consentement affiché. Portée par le jeton, elle garantit que le texte
 * enregistré est exactement celui que la personne a lu : s'il a changé dans les réglages entre
 * l'affichage et l'envoi, l'accord est redemandé.
 */
export function consentFingerprint(consentText: string): string {
  return createHash("sha256").update(consentText, "utf8").digest("base64url").slice(0, 22);
}

/** Jeton à placer dans le formulaire au moment de l'afficher, avec le texte de consentement affiché. */
export function createDemandeFormToken(now: Date, consentText: string, id: string = randomUUID()): string {
  return createSignedToken(
    { p: DEMANDE_TOKEN_PURPOSE, i: id, t: Math.floor(now.getTime() / 1000), c: consentFingerprint(consentText) },
    DEMANDE_TOKEN_TTL_SECONDS,
    now,
  );
}

export type DemandeTokenCheck =
  | { ok: true; submissionId: string; consentFingerprint: string }
  /** `invalide` : jeton absent, modifié ou expiré ; `trop_rapide` : envoyé moins de 3 s après l'affichage. */
  | { ok: false; reason: "invalide" | "trop_rapide" };

export function checkDemandeFormToken(token: string | null | undefined, now: Date): DemandeTokenCheck {
  const payload = DemandeTokenPayloadSchema.safeParse(verifySignedToken(token ?? "", now));
  if (!payload.success) return { ok: false, reason: "invalide" };
  if (now.getTime() / 1000 - payload.data.t < DEMANDE_MIN_FILL_SECONDS) return { ok: false, reason: "trop_rapide" };
  return { ok: true, submissionId: payload.data.i, consentFingerprint: payload.data.c };
}

/** Référence source idempotente d'un envoi du formulaire du site. */
export function siteSourceRef(submissionId: string): string {
  return `site-${submissionId}`;
}

// ---------------------------------------------------------------------------
// Validation des champs
// ---------------------------------------------------------------------------

const parseConsent = (text: string) => (text === CONSENT_VALUE ? true : fail(FIELD_MESSAGES.consent));

/** Schéma des champs du formulaire du site (la date dépend du jour : `now`). */
export function demandeSchema(now: Date) {
  return z.object({
    clientType: requiredField(FIELD_MESSAGES.clientType, parseClientType),
    firstName: requiredField(FIELD_MESSAGES.firstNameMissing, parseLine(100, FIELD_MESSAGES.firstNameTooLong)),
    lastName: requiredField(FIELD_MESSAGES.lastNameMissing, parseLine(100, FIELD_MESSAGES.lastNameTooLong)),
    companyName: optionalField(parseLine(200, FIELD_MESSAGES.companyTooLong)),
    email: optionalField(parseEmail),
    phone: optionalField(parsePhone),
    address: optionalField(parseLine(300, FIELD_MESSAGES.addressTooLong)),
    postcode: requiredField(FIELD_MESSAGES.postcodeMissing, parsePostcode),
    city: optionalField(parseLine(100, FIELD_MESSAGES.cityTooLong)),
    floor: optionalField(parseFloorValue),
    hasElevator: optionalField(parseYesNo),
    service: requiredField(FIELD_MESSAGES.serviceMissing, parseServiceChoice),
    surfaceM2: optionalField(parseSurface),
    quantity: optionalField(parseQuantityValue),
    soilingLevel: optionalField(parseSoilingLevel),
    desiredDate: optionalField(parseDesiredDateValue(now)),
    message: optionalField(parseBlock(2000, FIELD_MESSAGES.messageTooLong)),
    consent: requiredField(FIELD_MESSAGES.consent, parseConsent),
    // Formulaire vitres (absents du formulaire complet : restent vides).
    windowPlace: optionalField(parseChoice(WINDOW_PLACES)),
    countWindows: optionalField(parseWindowCount),
    countFrenchWindows: optionalField(parseWindowCount),
    countBayWindows: optionalField(parseWindowCount),
    countRoofWindows: optionalField(parseWindowCount),
    countShopWindows: optionalField(parseWindowCount),
    countGlassDoors: optionalField(parseWindowCount),
    countEntrances: optionalField(parseWindowCount),
    windowSides: optionalField(parseChoice(WINDOW_SIDES)),
    windowHeight: optionalField(parseChoice(WINDOW_HEIGHTS)),
    windowLastCleaned: optionalField(parseChoice(WINDOW_LAST_CLEANED)),
    windowFrequency: optionalField(parseChoice(WINDOW_FREQUENCIES)),
    extraVeranda: optionalField(parseChecked),
    windowVeranda: optionalField(parseChoice(WINDOW_VERANDAS)),
    extraSmallPanes: optionalField(parseChecked),
    extraFrames: optionalField(parseChecked),
    extraAfterWorks: optionalField(parseChecked),
    timing: optionalField(parseChoice(Object.keys(TIMING_LABELS) as TimingChoice[])),
  });
}

export type DemandeData = z.output<ReturnType<typeof demandeSchema>>;

/**
 * Règles entre champs, vérifiées sur les valeurs brutes pour s'afficher en même temps que les
 * erreurs de chaque champ (un raffinement Zod sur l'objet ne s'exécuterait qu'une fois tous les
 * champs valides).
 */
const DemandeCrossSchema = z
  .object({
    clientType: rawField(),
    companyName: rawField(),
    email: rawField(),
    phone: rawField(),
    timing: rawField(),
    desiredDate: rawField(),
  })
  .superRefine((raw, ctx) => {
    if (raw.timing.trim() === "date" && raw.desiredDate.trim() === "") {
      ctx.addIssue({ code: "custom", path: ["desiredDate"], message: FIELD_MESSAGES.timingDateMissing });
    }
    if (raw.email.trim() === "" && raw.phone.trim() === "") {
      ctx.addIssue({ code: "custom", path: ["email"], message: FIELD_MESSAGES.contactMissing });
    }
    if (raw.clientType.trim() === "pro" && raw.companyName.trim() === "") {
      ctx.addIssue({ code: "custom", path: ["companyName"], message: FIELD_MESSAGES.companyMissing });
    }
  });

export type DemandeParseResult = { ok: true; data: DemandeData } | { ok: false; fieldErrors: DemandeFieldErrors };

/**
 * Formulaire vitres : la prestation découle du lieu choisi (maison ou appartement → vitres du
 * logement, commerce → vitrines et bureaux, copropriété → parties communes).
 */
export function withWindowService(values: DemandeValues): DemandeValues {
  const place = values.windowPlace?.trim();
  return isWindowPlace(place) ? { ...values, service: WINDOW_PLACE_SERVICE[place] } : values;
}

export function parseDemande(values: DemandeValues, now: Date): DemandeParseResult {
  const fields = demandeSchema(now).safeParse(values);
  const cross = DemandeCrossSchema.safeParse(values);
  if (fields.success && cross.success) return { ok: true, data: fields.data };
  return { ok: false, fieldErrors: collectFieldErrors([fields, cross], isDemandeField) };
}

/** Lit les champs texte d'un envoi (FormData) : seules les chaînes sont retenues, bornées. */
export function readDemandeValues(get: (name: string) => unknown): DemandeValues {
  const values: DemandeValues = {};
  for (const field of DEMANDE_TEXT_FIELDS) {
    const value = get(field);
    // Bornage défensif : aucun champ légitime n'approche cette taille (message : 2 000 caractères).
    if (typeof value === "string") values[field] = value.slice(0, 10_000);
  }
  return values;
}

// ---------------------------------------------------------------------------
// Conversion en demande entrante
// ---------------------------------------------------------------------------

/** Texte exact de la case de consentement (réglage `collecte.texteConsentementSite`). */
export async function loadSiteConsentText(db: DbOrTx): Promise<string> {
  const [collecte, societe] = await Promise.all([getSetting(db, "collecte"), getSetting(db, "societe")]);
  return withCompanyName(collecte.texteConsentementSite, societe.nom.trim());
}

/**
 * Réponses conservées dans `leads.raw_payload` (ni consentement, ni pot de miel) : valeurs
 * saisies telles quelles, sauf celles écartées (`ignored`). Le détail des vitres y figure en
 * clair (« Vitres – Fenêtres : 6 ») plutôt que sous les noms techniques des champs.
 */
function rawAnswers(
  values: DemandeValues,
  p: { ignored: ReadonlySet<DemandeTextField>; windows: WindowDetails | null; timing: TimingChoice | undefined },
): Record<string, string> {
  const answers: Record<string, string> = {};
  for (const field of DEMANDE_TEXT_FIELDS) {
    if (field === "consent" || isWindowFormField(field) || p.ignored.has(field)) continue;
    const value = values[field]?.trim();
    if (value) answers[field] = value.slice(0, 5000);
  }
  if (p.windows) {
    for (const line of describeWindowDetails(p.windows)) answers[`Vitres – ${line.label}`] = line.value;
  }
  if (p.timing) answers["Délai souhaité"] = TIMING_LABELS[p.timing];
  return answers;
}

/** Détail des vitres d'un envoi du formulaire vitres (null pour le formulaire complet). */
export function windowDetailsFromDemande(data: DemandeData): WindowDetails | null {
  const place = data.windowPlace;
  if (!place) return null;
  const quantites: WindowDetails["quantites"] = {};
  // Seuls les compteurs du lieu choisi comptent (un compteur rempli puis masqué est ignoré).
  for (const item of WINDOW_ITEMS_BY_PLACE[place]) {
    const n = data[WINDOW_COUNT_FIELDS[item]];
    if (n !== undefined) quantites[item] = n;
  }
  const details: WindowDetails = {
    lieu: place,
    quantites,
    options: WINDOW_EXTRAS_BY_PLACE[place].filter((extra) => data[WINDOW_EXTRA_FIELDS[extra]] === true),
  };
  if (data.windowSides) details.cotes = data.windowSides;
  // Appartement : c'est l'étage (et l'ascenseur) qui compte.
  if (data.windowHeight && place !== "appartement") details.hauteur = data.windowHeight;
  if (data.windowLastCleaned) details.dernierNettoyage = data.windowLastCleaned;
  if (data.windowFrequency) details.frequence = data.windowFrequency;
  // Précision sur le toit : seulement si la véranda est cochée (et proposée pour ce lieu).
  if (data.windowVeranda && details.options.includes("veranda")) details.veranda = data.windowVeranda;
  return details;
}

/**
 * Demande entrante du formulaire du site. La surface et la quantité ne sont retenues que si la
 * prestation choisie s'en sert (un champ resté rempli puis masqué n'est pas pris en compte).
 */
export function mapDemandeToIncoming(
  data: DemandeData,
  p: {
    submissionId: string;
    receivedAt: Date;
    consentText: string;
    values: DemandeValues;
    photos: string[];
    origin?: LeadOrigin | null;
  },
): IncomingLead {
  const service = isCatalogService(data.service) ? data.service : null;
  const windows = service && isWindowService(service) ? windowDetailsFromDemande(data) : null;
  // Champs restés remplis puis masqués par un choix ultérieur : non pris en compte.
  const ignored = new Set<DemandeTextField>();
  if (windows && windows.lieu !== "appartement") ignored.add("floor").add("hasElevator");
  if (data.timing && data.timing !== "date") ignored.add("desiredDate");

  const known: KnownLeadFields = {};
  if (service) known.service = service;
  if (data.surfaceM2 !== undefined && isFieldRelevantForService(service, "surface_m2")) known.surfaceM2 = data.surfaceM2;
  if (data.quantity !== undefined && isFieldRelevantForService(service, "quantite")) known.quantity = data.quantity;
  if (data.soilingLevel !== undefined) known.soilingLevel = data.soilingLevel;
  if (data.desiredDate !== undefined && !ignored.has("desiredDate")) known.desiredDate = data.desiredDate;
  if (data.timing && data.timing !== "date") known.desiredDateText = TIMING_LABELS[data.timing];
  if (data.floor !== undefined && !ignored.has("floor")) known.floor = data.floor;
  // Rez-de-chaussée ou sous-sol : la question de l'ascenseur ne se pose pas.
  if (data.hasElevator !== undefined && !ignored.has("hasElevator") && (data.floor === undefined || data.floor > 0)) {
    known.hasElevator = data.hasElevator;
  }
  if (windows) {
    // Quantité de la fiche de chiffrage : le nombre total de vitres déclarées.
    const panes = windowPaneCount(windows);
    if (panes > 0) known.quantity = panes;
    if (windows.dernierNettoyage && known.soilingLevel === undefined) {
      known.soilingLevel = WINDOW_LAST_CLEANED_SOILING[windows.dernierNettoyage];
    }
  }

  return {
    source: "site",
    sourceRef: siteSourceRef(p.submissionId),
    receivedAt: p.receivedAt,
    contact: {
      type: data.clientType,
      firstName: data.firstName,
      lastName: data.lastName,
      companyName: data.clientType === "pro" ? (data.companyName ?? null) : null,
      email: data.email ?? null,
      phone: data.phone ?? null,
      address: data.address ?? null,
      postcode: data.postcode,
      city: data.city ?? null,
    },
    consent: { text: p.consentText, channel: "site_form", at: p.receivedAt },
    answers: rawAnswers(p.values, { ignored, windows, timing: data.timing }),
    known,
    message: data.message ?? null,
    photos: p.photos,
    ...(windows ? { options: { vitres: windows } } : {}),
    ...(p.origin ? { origin: p.origin } : {}),
  };
}

// ---------------------------------------------------------------------------
// Envoi
// ---------------------------------------------------------------------------

export const DEMANDE_MESSAGES = {
  fix: "Certains champs sont à corriger : voir les messages sous chaque champ.",
  expired:
    "Ce formulaire a expiré ou n'a pas pu être vérifié. Vos réponses sont conservées : vérifiez-les puis renvoyez le formulaire.",
  tooFast: "Votre envoi a été trop rapide pour être vérifié. Vérifiez vos réponses puis renvoyez le formulaire.",
  consentChanged:
    "Le texte de l'accord pour être recontacté vient d'être modifié. Relisez-le, cochez de nouveau la case puis renvoyez le formulaire.",
  technical:
    "Votre demande n'a pas pu être enregistrée à cause d'un problème technique. Réessayez dans quelques minutes ou appelez-nous.",
  reselectPhotos: "Pour des raisons de sécurité, les photos doivent être sélectionnées de nouveau.",
  tooMany:
    "Trop de demandes ont été envoyées depuis cette connexion. Vos réponses sont conservées : réessayez dans une heure ou appelez-nous.",
} as const;

export type DemandeDeps = {
  db: DbOrTx;
  now: () => Date;
  /** Émet l'événement « demande reçue » (Inngest `leadReceived`, id `lead-recu-<leadId>`). */
  emitLeadReceived: (leadId: string) => Promise<void>;
  /** Contrôle complet (octets réels) puis dépôt ; lève `PhotoValidationError` si un fichier est refusé. */
  uploadPhotos: (files: File[], prefix: string) => Promise<string[]>;
  reportError: (error: unknown, context: Record<string, string>) => void;
  /** Nouveau jeton de formulaire (pour le texte de consentement donné), quand celui de l'envoi n'est plus valable. */
  newFormToken: (consentText: string) => string;
  /**
   * Limite par visiteur : consomme une place et renvoie `false` si la limite est atteinte.
   * Appelée seulement juste avant d'enregistrer une NOUVELLE demande (un champ à corriger ou un
   * double envoi ne compte pas). Sans elle, un robot pourrait créer des demandes en masse :
   * appels IA (plafond mensuel épuisé) et, une fois les modèles pré-approuvés, SMS envoyés à
   * des numéros inconnus.
   */
  throttle: () => boolean;
};

export type DemandeInput = {
  values: DemandeValues;
  formToken: string;
  honeypot: string;
  photos: File[];
  /** Origine déjà minimisée (`parseLeadOrigin`) ; absente pour un envoi sans champs d'origine. */
  origin?: LeadOrigin | null;
};

export type DemandeSubmitResult =
  /** `leadId` null : envoi d'un robot ignoré (pot de miel). `photosSkipped` : photos non enregistrées. */
  | { ok: true; leadId: string | null; created: boolean; photosSkipped: boolean }
  /** `consentText` : texte de consentement actuel (absent si la base n'a pas pu être lue). */
  | { ok: false; message: string; fieldErrors: DemandeFieldErrors; formToken: string; consentText?: string };

export async function submitDemande(deps: DemandeDeps, input: DemandeInput): Promise<DemandeSubmitResult> {
  if (input.honeypot.trim() !== "") return { ok: true, leadId: null, created: false, photosSkipped: false };

  const now = deps.now();
  let consentText: string;
  try {
    consentText = await loadSiteConsentText(deps.db);
  } catch (err) {
    deps.reportError(err, { source: "formulaire-demande", etape: "lecture-reglages" });
    return { ok: false, message: DEMANDE_MESSAGES.technical, fieldErrors: {}, formToken: input.formToken };
  }
  const refuse = (message: string, fieldErrors: DemandeFieldErrors, formToken = input.formToken): DemandeSubmitResult => ({
    ok: false,
    message,
    fieldErrors,
    formToken,
    consentText,
  });

  const token = checkDemandeFormToken(input.formToken, now);
  if (!token.ok) {
    return token.reason === "trop_rapide"
      ? refuse(DEMANDE_MESSAGES.tooFast, {})
      : refuse(DEMANDE_MESSAGES.expired, {}, deps.newFormToken(consentText));
  }
  if (token.consentFingerprint !== consentFingerprint(consentText)) {
    return refuse(
      DEMANDE_MESSAGES.consentChanged,
      { consent: DEMANDE_MESSAGES.consentChanged },
      deps.newFormToken(consentText),
    );
  }

  const values = withWindowService(input.values);
  const parsed = parseDemande(values, now);
  const photoCheck = checkPhotoSelection(input.photos);
  if (!parsed.ok || !photoCheck.ok) {
    const fieldErrors: DemandeFieldErrors = parsed.ok ? {} : { ...parsed.fieldErrors };
    if (!photoCheck.ok) fieldErrors.photos = photoCheck.error;
    else if (input.photos.length > 0) fieldErrors.photos = DEMANDE_MESSAGES.reselectPhotos;
    return refuse(DEMANDE_MESSAGES.fix, fieldErrors);
  }

  const sourceRef = siteSourceRef(token.submissionId);
  try {
    // Double envoi : la demande existe déjà, rien n'est redéposé ni réécrit.
    const existing = await findLeadBySourceRef(deps.db, "site", sourceRef);
    if (existing) {
      await emitSafely(deps, existing.id);
      return { ok: true, leadId: existing.id, created: false, photosSkipped: false };
    }

    if (!deps.throttle()) return refuse(DEMANDE_MESSAGES.tooMany, {});

    let photos: string[] = [];
    let photosSkipped = false;
    if (input.photos.length > 0) {
      try {
        photos = await deps.uploadPhotos(input.photos, `site/${token.submissionId}`);
      } catch (err) {
        if (err instanceof PhotoValidationError) return refuse(DEMANDE_MESSAGES.fix, { photos: err.message });
        // Stockage non configuré ou indisponible : la demande passe avant les photos.
        deps.reportError(err, { source: "formulaire-demande", etape: "depot-photos" });
        photosSkipped = true;
      }
    }

    const incoming = mapDemandeToIncoming(parsed.data, {
      submissionId: token.submissionId,
      receivedAt: now,
      consentText,
      values,
      photos,
      origin: input.origin ?? null,
    });
    const result = await ingestIncomingLead(deps.db, incoming);
    await emitSafely(deps, result.lead.id);
    return { ok: true, leadId: result.lead.id, created: result.created, photosSkipped };
  } catch (err) {
    deps.reportError(err, { source: "formulaire-demande", etape: "enregistrement" });
    return refuse(DEMANDE_MESSAGES.technical, {});
  }
}

/** La demande est déjà en base : un échec d'émission est signalé, jamais montré à la personne. */
async function emitSafely(deps: DemandeDeps, leadId: string): Promise<void> {
  try {
    await deps.emitLeadReceived(leadId);
  } catch (err) {
    deps.reportError(err, { source: "formulaire-demande", etape: "emission-evenement" });
  }
}
