/**
 * Entrée du moteur de prix à partir d'une demande du CRM (fonction pure, serveur).
 *
 * Le détail des vitres vient du formulaire du site (`leads.options.vitres`). Une demande qui
 * n'a qu'un nombre total de vitres (formulaire Meta, saisie à la main, complément) est chiffrée
 * comme autant de fenêtres standard, et l'hypothèse est signalée à la personne qui valide ; le
 * lieu et la fréquence donnés par un formulaire court (`leads.options.indications`) sont repris.
 */
import { isWindowService, WINDOW_PLACE_SERVICE, type ContactType, type ServiceKey, type WindowPlace } from "@/lib/domain";
import { readWindowDetails, readWindowHints } from "@/lib/domain/window-details";
import type { Lead } from "@/db/schema";
import type { WindowPricingInput } from "./engine";

export type PricingLead = Pick<Lead, "service" | "options" | "quantity" | "soilingLevel" | "floor" | "hasElevator" | "distanceKm">;

/** Lieu par défaut d'une prestation (quand le formulaire ne l'a pas dit). */
const DEFAULT_PLACE: Partial<Record<ServiceKey, WindowPlace>> = {
  vitres: "maison",
  vitres_professionnels: "commerce",
  vitres_copropriete: "copropriete",
};

/** null : pas une prestation de vitres (le moteur ne la chiffre pas encore). */
export function windowPricingInput(lead: PricingLead, clientType: ContactType | null): WindowPricingInput | null {
  if (!isWindowService(lead.service)) return null;
  const service = lead.service;
  const assumptions: string[] = [];
  let details = readWindowDetails(lead.options);
  // Le détail doit correspondre à la prestation (la prestation a pu être corrigée à la main).
  if (details && WINDOW_PLACE_SERVICE[details.lieu] !== service) details = null;
  if (!details) {
    const hints = readWindowHints(lead.options);
    // Lieu déclaré dans le formulaire, s'il correspond à la prestation (sinon le lieu par défaut).
    const place = hints.lieu && WINDOW_PLACE_SERVICE[hints.lieu] === service ? hints.lieu : (DEFAULT_PLACE[service] ?? "maison");
    const quantity = lead.quantity ?? 0;
    details = { lieu: place, quantites: quantity > 0 ? { fenetres: quantity } : {}, options: [], ...(hints.frequence ? { frequence: hints.frequence } : {}) };
    if (quantity > 0) assumptions.push(`Pas de détail par type de vitre : ${quantity} fenêtre(s) standard comptée(s).`);
  } else if (lead.quantity !== null && lead.quantity !== undefined) {
    // Quantité corrigée sur la fiche : le détail par type n'est plus à jour.
    const declared = Object.entries(details.quantites)
      .filter(([item]) => item !== "entrees")
      .reduce((sum, [, n]) => sum + (n ?? 0), 0);
    if (declared !== lead.quantity) {
      assumptions.push(`Quantité de la fiche (${lead.quantity}) différente du détail du formulaire (${declared}) : le détail est utilisé, à vérifier.`);
    }
  }
  return {
    service,
    clientType,
    details,
    soilingLevel: lead.soilingLevel,
    floor: lead.floor,
    hasElevator: lead.hasElevator,
    distanceKm: lead.distanceKm,
    assumptions,
  };
}
