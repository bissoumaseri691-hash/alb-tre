/**
 * Agent 2 — pré-devis (SPEC « Agent 2 »). Le prix sort du moteur (`lib/pricing`) ; l'IA rédige
 * seulement le descriptif et le message ; rien ne part chez le client sans validation humaine.
 * Voir README.md.
 */
export { allowedAmountsCents, citedAmountsCents, countForeignAmounts } from "./amounts";
export { checkDevisControl } from "./control";
export { recordDevisFailure } from "./failure";
export { DEVIS_EVENT_TYPES, quotePath, quoteReviewPath } from "./journal";
export { prepareQuoteForLead } from "./pipeline";
export { OPEN_QUOTE_STATUSES, findOpenQuote, prepareQuoteStep } from "./prepare";
export { REDACTION_PROMPT_VERSION, REDACTION_SYSTEM_PROMPT, redactionSchema } from "./prompt";
export { redactionFacts, writeQuoteTextStep } from "./redaction";
export { findQualifiedLeadsWithoutQuote } from "./safety";
export { approvalSummary, submitQuoteStep } from "./submit";
export * from "./types";
