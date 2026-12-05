/**
 * CRM : contacts, demandes (leads), historique, transitions de statut, pipeline.
 * Toutes les fonctions reçoivent la base en paramètre (`Db` ou transaction) : aucune
 * connexion n'est ouverte ici, et les tests utilisent `createTestDb()` (PGlite).
 */
export * from "./normalize";
export * from "./types";
export * from "./origin";
export { CrmValidationError, ContactNotFoundError, InvalidTransitionError, LeadNotFoundError } from "./errors";
export { LEAD_EVENT_LABELS, LEAD_EVENT_TYPES, recordLeadEvent, type RecordLeadEventInput } from "./events";
export {
  findOrCreateContact,
  splitFullName,
  updateContactLocation,
  type ContactInput,
  type ContactLocation,
  type FindOrCreateContactResult,
} from "./contacts";
export { GEOCODED_LEAD_KEYS, RAW_LOCATION_LEAD_KEYS, updateLeadLocation, type LeadLocation } from "./location";
export { findLeadBySourceRef, ingestIncomingLead, OPEN_DUPLICATE_WINDOW_DAYS, type IngestResult } from "./ingest";
export {
  ALLOWED_TRANSITIONS,
  allowedNextStatuses,
  canTransition,
  changeLeadStatus,
  describeForbiddenTransition,
  isTerminalStatus,
  type ChangeLeadStatusParams,
} from "./status";
export {
  addLeadNote,
  getLeadDetail,
  LeadDetailsPatchSchema,
  updateLeadDetails,
  type LeadDetail,
  type LeadDetailsPatch,
} from "./leads";
export { listLeadsForPipeline, PIPELINE_LIMIT, type PipelineFilters, type PipelineLead } from "./pipeline";
export {
  CONTACT_LEADS_LIMIT,
  CONTACTS_LIMIT,
  listContactLeads,
  listContacts,
  type ContactLastLead,
  type ContactLeadItem,
  type ContactLeadsOptions,
  type ContactListFilters,
  type ContactListItem,
  type ContactListResult,
} from "./contact-list";
export { contactSearchCondition, escapeLike, type SearchPlace } from "./search";
