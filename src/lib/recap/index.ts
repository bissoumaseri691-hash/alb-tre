/**
 * lib/recap — email récapitulatif du matin envoyé aux propriétaires (SPEC « Notifications ») :
 * validations en attente, nouvelles demandes, demandes à appeler, erreurs des agents, coût IA.
 * Prénom, prestation, statut et lien seulement : jamais de coordonnées de client.
 */
export {
  CALL_REASONS,
  collectMorningRecap,
  RECAP_LIST_LIMIT,
  RELANCE_SANS_REPONSE_MS,
  type CallReason,
  type MorningRecapData,
  type RecapCallLead,
  type RecapLead,
} from "./collect";
export { buildMorningRecapEmail, type RecapEmail, type RecapFormatOptions } from "./format";
export {
  lastRecapStatus,
  previewMorningRecap,
  RECAP_MAX_ATTEMPTS,
  RECAP_SENDER,
  recapIdempotencyKey,
  runMorningRecap,
  type LastRecapStatus,
  type RecapDeps,
  type RecapRunResult,
} from "./run";
export {
  findDueRecapSlot,
  latestRecapSlot,
  RECAP_CATCH_UP_MS,
  recapSlotOn,
  type RecapPrefs,
  type RecapSlot,
} from "./schedule";
