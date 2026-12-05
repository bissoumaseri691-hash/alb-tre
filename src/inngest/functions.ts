import { createCollecteFunctions } from "@/agents/collecte/functions";
import { createCallbackFunction } from "./callback";
import { createRecapFunction } from "./recap";
import { createValidationFunction } from "./validation";

/**
 * Liste des fonctions servies par `/api/inngest`. Les dépendances réelles (`deps.ts`) ne sont
 * construites qu'à l'exécution : importer ce module ne demande aucune variable d'environnement.
 */
export const functions = [
  ...createCollecteFunctions(),
  createValidationFunction(),
  createRecapFunction(),
  createCallbackFunction(),
];
