import { describe, expect, it } from "vitest";
import { SERVICE_KEYS, SERVICES } from "@/lib/domain";
import { decideQualification, missingFieldsFor, type DecisionFields, type QualificationInput } from "./decide";

const NO_FIELDS: DecisionFields = {
  surfaceM2: null,
  quantity: null,
  soilingLevel: null,
  desiredDate: null,
  desiredDateText: null,
  floor: null,
  hasElevator: null,
};

/** Demande de fin de bail complète, dans la zone. */
function input(patch: Partial<QualificationInput> = {}): QualificationInput {
  return {
    intention: "demande_prestation",
    openDuplicateOfLeadId: null,
    service: "fin_de_bail",
    location: { status: "geocodee", inZone: true },
    fields: { ...NO_FIELDS, surfaceM2: 45, soilingLevel: "standard" },
    ...patch,
  };
}

const DUPLICATE = "8f0e2a7c-3b1d-4c5e-9f6a-1b2c3d4e5f60";

describe("decideQualification — ordre des règles", () => {
  const table: Array<[string, Partial<QualificationInput>, ReturnType<typeof decideQualification>]> = [
    ["spam", { intention: "spam" }, { outcome: "rejete", reason: "spam" }],
    ["candidature", { intention: "candidature_emploi" }, { outcome: "rejete", reason: "candidature" }],
    ["démarchage", { intention: "demarchage_commercial" }, { outcome: "rejete", reason: "demarchage" }],
    ["autre → humain", { intention: "autre" }, { outcome: "humain", reason: "intention_autre" }],
    [
      "candidature hors zone : la candidature l'emporte",
      { intention: "candidature_emploi", location: { status: "geocodee", inZone: false } },
      { outcome: "rejete", reason: "candidature" },
    ],
    [
      "démarchage d'un doublon : le démarchage l'emporte",
      { intention: "demarchage_commercial", openDuplicateOfLeadId: DUPLICATE },
      { outcome: "rejete", reason: "demarchage" },
    ],
    ["doublon ouvert", { openDuplicateOfLeadId: DUPLICATE }, { outcome: "rejete", reason: "doublon" }],
    [
      "doublon hors zone : le doublon l'emporte",
      { openDuplicateOfLeadId: DUPLICATE, location: { status: "geocodee", inZone: false } },
      { outcome: "rejete", reason: "doublon" },
    ],
    ["hors catalogue", { service: "hors_catalogue" }, { outcome: "rejete", reason: "hors_service" }],
    [
      "hors catalogue et hors zone : hors service",
      { service: "hors_catalogue", location: { status: "geocodee", inZone: false } },
      { outcome: "rejete", reason: "hors_service" },
    ],
    ["hors zone", { location: { status: "geocodee", inZone: false } }, { outcome: "rejete", reason: "hors_zone" }],
    [
      "hors zone et incomplète : le refus hors zone l'emporte",
      { location: { status: "geocodee", inZone: false }, fields: NO_FIELDS },
      { outcome: "rejete", reason: "hors_zone" },
    ],
    [
      "lieu introuvable : à confirmer, jamais un refus",
      { location: { status: "introuvable" } },
      { outcome: "a_completer", missingFields: ["localisation"] },
    ],
    ["lieu absent", { location: { status: "absente" } }, { outcome: "a_completer", missingFields: ["localisation"] }],
    [
      "surface manquante",
      { fields: { ...NO_FIELDS, soilingLevel: "tres_sale" } },
      { outcome: "a_completer", missingFields: ["surface_m2"] },
    ],
    [
      "salissure manquante",
      { fields: { ...NO_FIELDS, surfaceM2: 70 } },
      { outcome: "a_completer", missingFields: ["niveau_salissure"] },
    ],
    [
      "service inconnu : seul le service est demandé",
      { service: null, fields: NO_FIELDS },
      { outcome: "a_completer", missingFields: ["service"] },
    ],
    [
      "service inconnu et lieu absent",
      { service: null, location: { status: "absente" } },
      { outcome: "a_completer", missingFields: ["service", "localisation"] },
    ],
    [
      "plusieurs champs manquants, dans l'ordre du catalogue",
      { location: { status: "absente" }, fields: NO_FIELDS },
      { outcome: "a_completer", missingFields: ["localisation", "surface_m2", "niveau_salissure"] },
    ],
    ["complète", {}, { outcome: "qualifie" }],
    [
      "canapé avec nombre de places",
      { service: "canape", fields: { ...NO_FIELDS, quantity: 3 } },
      { outcome: "qualifie" },
    ],
    [
      "canapé sans nombre de places",
      { service: "canape", fields: NO_FIELDS },
      { outcome: "a_completer", missingFields: ["quantite"] },
    ],
    [
      "bureaux : la surface suffit",
      { service: "bureaux_commerces", fields: { ...NO_FIELDS, surfaceM2: 180 } },
      { outcome: "qualifie" },
    ],
    [
      "surface nulle : manquante",
      { fields: { ...NO_FIELDS, surfaceM2: 0, soilingLevel: "leger" } },
      { outcome: "a_completer", missingFields: ["surface_m2"] },
    ],
  ];

  it.each(table)("%s", (_label, patch, expected) => {
    expect(decideQualification(input(patch))).toEqual(expected);
  });

  it("chaque service du catalogue est qualifié quand ses champs obligatoires sont remplis", () => {
    const full: DecisionFields = {
      surfaceM2: 50,
      quantity: 2,
      soilingLevel: "standard",
      desiredDate: "2026-12-01",
      desiredDateText: null,
      floor: 2,
      hasElevator: true,
    };
    for (const service of SERVICE_KEYS) {
      expect(decideQualification(input({ service, fields: full })), service).toEqual({ outcome: "qualifie" });
      const missing = missingFieldsFor(input({ service, fields: NO_FIELDS }));
      expect(missing, service).toEqual(SERVICES[service].required.filter((f) => f !== "localisation"));
    }
  });
});
