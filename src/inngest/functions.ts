import { createCollecteFunctions } from "@/agents/collecte/functions";
import { createDevisFunctions } from "@/agents/devis/functions";
import { createPubMonitorFunction, createPubProposalsFunction } from "@/agents/pub/functions";
import { createRelancesFunction, createReviewsFunction } from "@/agents/relances/functions";
import { createCoprosFunction, createProspectFollowUpFunction, createProspectRepliesFunction, createVeilleFunction } from "@/agents/veille/functions";
import { createCallbackFunction } from "./callback";
import { createPriceGapsFunction } from "./price-gaps";
import { createRecapFunction } from "./recap";
import { createRgpdPurgeFunction } from "./rgpd";
import { createValidationFunction } from "./validation";

/**
 * Liste des fonctions servies par `/api/inngest`. Les dépendances réelles (`deps.ts`) ne sont
 * construites qu'à l'exécution : importer ce module ne demande aucune variable d'environnement.
 */
export const functions = [
  ...createCollecteFunctions(),
  ...createDevisFunctions(),
  createRelancesFunction(),
  createReviewsFunction(),
  createVeilleFunction(),
  createCoprosFunction(),
  createProspectFollowUpFunction(),
  createProspectRepliesFunction(),
  createValidationFunction(),
  createRecapFunction(),
  createCallbackFunction(),
  createRgpdPurgeFunction(),
  createPriceGapsFunction(),
  createPubMonitorFunction(),
  createPubProposalsFunction(),
];
