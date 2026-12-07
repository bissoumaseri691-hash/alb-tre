/**
 * lib/pricing — moteur de prix (phase 2). Tout montant d'un devis sort d'ici, jamais de l'IA.
 * - `engine.ts` : calcul pur (aussi utilisé par le simulateur de Réglages, dans le navigateur) ;
 * - `window-grid*.ts` : grille des vitres (types, validation) ;
 * - `input.ts` : entrée du moteur à partir d'une demande ;
 * - `welcome.ts` : offre de bienvenue (1re intervention), applicable ou non ;
 * - `store.ts` : grilles et réglages en base.
 */
export * from "./money";
export * from "./engine";
export * from "./window-grid";
export * from "./window-grid-schema";
export * from "./input";
export * from "./welcome";
export * from "./store";
