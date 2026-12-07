/**
 * Offre de bienvenue (réglage `offreBienvenue`) : remise sur la 1re intervention d'un nouveau
 * client, celle qu'annoncent les publicités (« −20 % sur votre forfait Maison »). Le taux, les
 * dates et les lieux concernés sont des réglages ; rien n'est écrit dans le code.
 *
 * Fonction PURE et sans Zod (utilisée aussi par le simulateur, dans le navigateur). Le moteur
 * (`priceWindows`) applique ensuite l'offre, non cumulable avec la remise de passage régulier.
 */
import type { WindowPlace } from "@/lib/domain";
import type { WelcomeOfferApplied } from "./engine";

/** Forme du réglage (validé par Zod dans `lib/settings`). */
export type WelcomeOfferSettings = {
  active: boolean;
  /** Remise en points de base (2000 = 20 %). */
  remiseBp: number;
  /** Dates civiles AAAA-MM-JJ (fuseau des réglages), bornes incluses ; null = sans limite. */
  du: string | null;
  au: string | null;
  /** Lieux concernés (ex. maison seulement). */
  lieux: readonly WindowPlace[];
  /** Libellé de la ligne du devis (« Offre de bienvenue, 1re intervention »). */
  libelle: string;
};

export type WelcomeOfferContext = {
  place: WindowPlace;
  /** Date civile (AAAA-MM-JJ, fuseau des réglages) à laquelle la demande est arrivée. */
  requestDate: string;
  /** Le contact a déjà signé une prestation : ce n'est plus une 1re intervention. */
  returningClient: boolean;
};

/** Pourquoi l'offre ne s'applique pas (null : elle s'applique). */
export type WelcomeOfferRefusal = "inactive" | "client_connu" | "lieu" | "avant" | "apres";

export function welcomeOfferRefusal(offer: WelcomeOfferSettings, ctx: WelcomeOfferContext): WelcomeOfferRefusal | null {
  if (!offer.active || offer.remiseBp <= 0) return "inactive";
  if (ctx.returningClient) return "client_connu";
  if (!offer.lieux.includes(ctx.place)) return "lieu";
  // Dates AAAA-MM-JJ : l'ordre alphabétique est l'ordre chronologique.
  if (offer.du && ctx.requestDate < offer.du) return "avant";
  if (offer.au && ctx.requestDate > offer.au) return "apres";
  return null;
}

/** Date civile AAAA-MM-JJ d'un instant dans le fuseau donné (date d'arrivée d'une demande). */
export function civilDateIn(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("fr-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant).slice(0, 10);
}

/** L'offre à passer au moteur, ou null si elle ne s'applique pas à cette demande. */
export function welcomeOfferFor(offer: WelcomeOfferSettings, ctx: WelcomeOfferContext): WelcomeOfferApplied | null {
  return welcomeOfferRefusal(offer, ctx) === null ? { remiseBp: offer.remiseBp, libelle: offer.libelle } : null;
}
