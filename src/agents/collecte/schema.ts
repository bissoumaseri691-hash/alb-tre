import { z } from "zod";
import { isRealIsoDate } from "@/lib/crm/utils";
import { SERVICE_KEYS, SOILING_LEVELS, type ServiceKey } from "@/lib/domain";

/**
 * Schéma de sortie de l'extraction IA (agent 1).
 *
 * L'IA remplit des champs, le code décide : ce schéma ne contient AUCUN champ de prix, de
 * remise, de délai, de disponibilité ni d'action. Il est strict (toute clé non prévue est
 * rejetée) et chaque champ est obligatoire, `null` signifiant « inconnu ».
 *
 * Compatibilité avec les sorties structurées de Claude (vérifié le 05/12/2026 sur
 * platform.claude.com/docs/en/build-with-claude/structured-outputs) : `additionalProperties:
 * false` partout, aucun paramètre optionnel (limite 24), 12 champs à types multiples (limite 16),
 * format `date` pris en charge ; les bornes numériques et de longueur ne sont pas imposées par
 * l'API (elles passent dans les descriptions) mais revalidées ici par Zod.
 */

export const INTENTIONS = [
  "demande_prestation",
  "candidature_emploi",
  "demarchage_commercial",
  "spam",
  "autre",
] as const;
export type Intention = (typeof INTENTIONS)[number];

export const EXTRACTED_CLIENT_TYPES = ["particulier", "pro", "inconnu"] as const;
export type ExtractedClientType = (typeof EXTRACTED_CLIENT_TYPES)[number];

/** Demande de prestation qui n'est dans aucun service du catalogue (ex. ménage régulier à domicile). */
export const SERVICE_HORS_CATALOGUE = "hors_catalogue";
/** Prestation non identifiable. */
export const SERVICE_INCONNU = "inconnu";

type ExtractedServiceValue = ServiceKey | typeof SERVICE_HORS_CATALOGUE | typeof SERVICE_INCONNU;
export const EXTRACTED_SERVICES: [ExtractedServiceValue, ...ExtractedServiceValue[]] = [
  SERVICE_HORS_CATALOGUE,
  SERVICE_INCONNU,
  ...SERVICE_KEYS,
];
export type ExtractedService = (typeof EXTRACTED_SERVICES)[number];

/** Bornes de plausibilité (toutes incluses dans celles de la fiche, `LeadDetailsPatchSchema`). */
export const EXTRACTION_LIMITS = {
  surfaceM2Max: 1_000_000,
  piecesMax: 200,
  quantiteMax: 1_000,
  etageMin: -5,
  etageMax: 200,
  texteCourtMax: 300,
  resumeMax: 400,
} as const;

const texteCourt = z.string().max(EXTRACTION_LIMITS.texteCourtMax);

export const ExtractionSchema = z.strictObject({
  intention: z.enum(INTENTIONS).describe("Nature de la demande entrante."),
  typeClient: z.enum(EXTRACTED_CLIENT_TYPES).describe("Type de client ; « inconnu » si rien ne permet de trancher."),
  service: z
    .enum(EXTRACTED_SERVICES)
    .describe("Clé du catalogue des services, « hors_catalogue » ou « inconnu »."),
  surfaceM2: z
    .number()
    .positive()
    .max(EXTRACTION_LIMITS.surfaceM2Max)
    .nullable()
    .describe("Surface à nettoyer en m², seulement si elle est écrite ; sinon null."),
  nombrePieces: z
    .number()
    .int()
    .min(1)
    .max(EXTRACTION_LIMITS.piecesMax)
    .nullable()
    .describe("Nombre de pièces principales (T3 = 3, studio = 1) ; sinon null."),
  quantite: z
    .number()
    .int()
    .min(1)
    .max(EXTRACTION_LIMITS.quantiteMax)
    .nullable()
    .describe("Canapé : nombre de places assises ; matelas ou tapis : nombre d'unités ; sinon null."),
  niveauSalissure: z
    .enum(SOILING_LEVELS)
    .nullable()
    .describe("Niveau de salissure, seulement si l'état est décrit ; sinon null."),
  dateSouhaitee: z
    .string()
    .refine(isRealIsoDate, "Date AAAA-MM-JJ attendue")
    .meta({ format: "date" })
    .nullable()
    .describe("Date d'intervention souhaitée (AAAA-MM-JJ) si elle est précise ; sinon null."),
  dateSouhaiteeTexte: texteCourt
    .nullable()
    .describe("Formulation du client pour la date, l'échéance ou l'urgence ; sinon null."),
  etage: z
    .number()
    .int()
    .min(EXTRACTION_LIMITS.etageMin)
    .max(EXTRACTION_LIMITS.etageMax)
    .nullable()
    .describe("Étage du lieu à nettoyer (rez-de-chaussée = 0) ; sinon null."),
  ascenseur: z.boolean().nullable().describe("Présence d'un ascenseur, si elle est indiquée ; sinon null."),
  photosMentionnees: z.boolean().describe("Vrai si la personne dit avoir joint ou pouvoir envoyer des photos."),
  localisation: z
    .strictObject({
      adresse: texteCourt.nullable().describe("Numéro et rue du lieu à nettoyer, sans la ville ; sinon null."),
      codePostal: z.string().max(20).nullable().describe("Code postal à 5 chiffres s'il est écrit ; sinon null."),
      ville: z.string().max(120).nullable().describe("Commune du lieu à nettoyer si elle est écrite ; sinon null."),
    })
    .describe("Lieu de l'intervention tel qu'il est écrit dans la demande."),
  nomSociete: z
    .string()
    .max(200)
    .nullable()
    .describe("Nom de l'entreprise, du syndic ou de l'organisme du demandeur s'il est écrit ; sinon null."),
  resume: z
    .string()
    .min(1)
    .max(EXTRACTION_LIMITS.resumeMax)
    .describe("Une phrase neutre en français (200 caractères au plus) décrivant la demande pour un humain."),
});

export type Extraction = z.infer<typeof ExtractionSchema>;

/** Relit une extraction stockée dans `leads.extracted` ; null si absente ou non conforme. */
export function parseStoredExtraction(value: unknown): Extraction | null {
  if (value === null || value === undefined) return null;
  const parsed = ExtractionSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
