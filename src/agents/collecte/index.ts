/**
 * Agent 1 — collecte et qualification (SPEC « Agent 1 »). Voir README.md du dossier.
 *
 * API pour l'orchestration (fonctions Inngest) : fonctions asynchrones à dépendances injectées,
 * idempotentes, qui ne renvoient que des identifiants et des statuts.
 */
export {
  COLLECTE_ACTOR,
  COLLECTE_AGENT,
  type ApplyDeps,
  type CollecteDeps,
  type CollecteEmittedEvent,
  type ControlResult,
  type DecideAndApplyResult,
  type DecideOutcome,
  type ExtractStepResult,
  type ExtractStepStatus,
  type GeocodeStepResult,
  type GeocodeStepStatus,
  type NotifyingDeps,
  type ProcessLeadResult,
  type ReevaluateResult,
  type ReminderResult,
  type SendingDeps,
} from "./types";

// Étapes et enchaînement
export { ingestMetaLead, applyMandatoryMetaConsent, type IngestMetaLeadDeps } from "./ingest";
export { checkCollecteControl } from "./control";
export { geocodeLeadStep, locateReliably } from "./location";
export { extractLeadStep, mergeExtraction } from "./extraction";
export { decideAndApplyStep } from "./apply";
export { processLead, reevaluateAfterComplement } from "./pipeline";
export { sendComplementReminder } from "./reminder";
export {
  findLeadsToReprocess,
  findComplementsToReevaluate,
  alertUnprocessedLeads,
  SAFETY_BATCH_LIMIT,
  type ComplementToReevaluate,
} from "./safety";
export { recordProcessingFailure, isNonRetriable } from "./failure";

// Décision (fonction pure) et schéma de l'extraction
export {
  decideQualification,
  missingFieldsFor,
  type QualificationDecision,
  type QualificationInput,
} from "./decide";
export { ExtractionSchema, INTENTIONS, parseStoredExtraction, type Extraction, type Intention } from "./schema";
export { PROMPT_VERSION } from "./prompt";

// Lien du mini-formulaire, clés des messages et événements
export {
  COMPLEMENT_PATH,
  COMPLEMENT_TOKEN_PURPOSE,
  MESSAGE_KEYS,
  buildComplementLink,
  createComplementToken,
  readComplementToken,
} from "./messages";
export { COLLECTE_EVENT_TYPES, collecteEvent, collecteEventId } from "./journal";
