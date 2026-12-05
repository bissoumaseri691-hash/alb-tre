import {
  QUOTE_FIELDS,
  SERVICES,
  type QuoteField,
  type RejectionReason,
  type ServiceKey,
  type SoilingLevel,
} from "@/lib/domain";
import { SERVICE_HORS_CATALOGUE, type Intention } from "./schema";

/**
 * Décision de qualification : fonction PURE (aucune base, aucun réseau, aucune horloge).
 *
 * L'IA a rempli des champs ; c'est ce code, et lui seul, qui décide de la suite. Ordre des règles :
 *  1. spam → rejet « spam » ; candidature d'emploi → rejet « candidature » ; démarchage reçu →
 *     rejet « demarchage » ;
 *  2. autre chose qu'une demande de prestation (question, réclamation…) → « humain » : la demande
 *     reste « nouveau », un humain est prévenu, aucune réponse automatique ;
 *  3. doublon d'une demande encore ouverte du même client → rejet « doublon » ;
 *  4. prestation hors catalogue (ex. ménage régulier à domicile) → rejet « hors_service » ;
 *  5. lieu géocodé et hors zone → rejet « hors_zone » ;
 *  6. champs indispensables au chiffrage manquants (`SERVICES[service].required` ; service
 *     inconnu → « service » ; lieu absent ou non géocodable → « localisation ») → « a_completer » ;
 *  7. sinon → « qualifie ».
 */

/** Service retenu après fusion formulaire + extraction. */
export type DecisionService = ServiceKey | typeof SERVICE_HORS_CATALOGUE | null;

/**
 * Situation du lieu de la demande :
 * - `absente` : aucun lieu connu ;
 * - `introuvable` : un lieu est saisi mais n'a pas pu être géocodé de façon fiable ;
 * - `geocodee` : lieu géocodé, avec le verdict de zone.
 */
export type DecisionLocation =
  | { status: "absente" }
  | { status: "introuvable" }
  | { status: "geocodee"; inZone: boolean };

export type DecisionFields = {
  surfaceM2: number | null;
  quantity: number | null;
  soilingLevel: SoilingLevel | null;
  desiredDate: string | null;
  desiredDateText: string | null;
  floor: number | null;
  hasElevator: boolean | null;
};

export type QualificationInput = {
  intention: Intention;
  /** Identifiant de la demande d'origine si celle-ci est encore ouverte (non terminale), sinon null. */
  openDuplicateOfLeadId: string | null;
  service: DecisionService;
  location: DecisionLocation;
  fields: DecisionFields;
};

export type QualificationDecision =
  | { outcome: "rejete"; reason: RejectionReason }
  | { outcome: "humain"; reason: "intention_autre" }
  | { outcome: "a_completer"; missingFields: QuoteField[] }
  | { outcome: "qualifie" };

/** Vrai si le champ de chiffrage est renseigné sur la fiche. */
function isFieldProvided(field: QuoteField, input: QualificationInput): boolean {
  const { fields } = input;
  switch (field) {
    case "service":
      return input.service !== null && input.service !== SERVICE_HORS_CATALOGUE;
    case "localisation":
      return input.location.status === "geocodee";
    case "surface_m2":
      return fields.surfaceM2 !== null && fields.surfaceM2 > 0;
    case "quantite":
      return fields.quantity !== null && fields.quantity > 0;
    case "niveau_salissure":
      return fields.soilingLevel !== null;
    case "date_souhaitee":
      return fields.desiredDate !== null || (fields.desiredDateText ?? "").trim() !== "";
    case "etage_ascenseur":
      // Au rez-de-chaussée ou en sous-sol, la question de l'ascenseur ne se pose pas.
      return fields.floor !== null && (fields.floor <= 0 || fields.hasElevator !== null);
    default: {
      // Un nouveau champ de chiffrage doit être traité ici (erreur de compilation sinon).
      const unknown: never = field;
      throw new Error(`Champ de chiffrage non géré : ${String(unknown)}`);
    }
  }
}

/**
 * Champs indispensables au chiffrage encore manquants, dans l'ordre de `QUOTE_FIELDS`.
 * Service inconnu : seul « service » (et « localisation » si le lieu n'est pas géocodé) peut
 * être demandé, les autres champs dépendant du service.
 */
export function missingFieldsFor(input: QualificationInput): QuoteField[] {
  const service = input.service !== null && input.service !== SERVICE_HORS_CATALOGUE ? input.service : null;
  const required: readonly QuoteField[] = service ? ["service", ...SERVICES[service].required] : ["service", "localisation"];
  return QUOTE_FIELDS.filter((field) => required.includes(field) && !isFieldProvided(field, input));
}

export function decideQualification(input: QualificationInput): QualificationDecision {
  // 1. Ce qui n'est pas une demande de client.
  switch (input.intention) {
    case "spam":
      return { outcome: "rejete", reason: "spam" };
    case "candidature_emploi":
      return { outcome: "rejete", reason: "candidature" };
    case "demarchage_commercial":
      return { outcome: "rejete", reason: "demarchage" };
    // 2. Ni devis ni indésirable : un humain répond, jamais l'automate.
    case "autre":
      return { outcome: "humain", reason: "intention_autre" };
    case "demande_prestation":
      break;
    default: {
      const unknown: never = input.intention;
      throw new Error(`Intention non gérée : ${String(unknown)}`);
    }
  }

  // 3. Même client, demande encore ouverte : on garde la demande d'origine.
  if (input.openDuplicateOfLeadId !== null) return { outcome: "rejete", reason: "doublon" };

  // 4. Prestation que la société ne propose pas.
  if (input.service === SERVICE_HORS_CATALOGUE) return { outcome: "rejete", reason: "hors_service" };

  // 5. Lieu connu et hors de la zone desservie.
  if (input.location.status === "geocodee" && !input.location.inZone) return { outcome: "rejete", reason: "hors_zone" };

  // 6. Il manque de quoi chiffrer.
  const missingFields = missingFieldsFor(input);
  if (missingFields.length > 0) return { outcome: "a_completer", missingFields };

  // 7. Fiche complète, dans la zone.
  return { outcome: "qualifie" };
}
