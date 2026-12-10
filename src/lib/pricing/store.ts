/**
 * Grille tarifaire et réglages des devis en base (serveur).
 *
 * Une grille par prestation de vitres dans `price_rules` : la ligne active fait foi. Modifier
 * une grille DÉSACTIVE l'ancienne ligne et en crée une nouvelle (historique des tarifs : un
 * devis garde la trace de la grille qui l'a calculé). La base est reçue en paramètre.
 */
import { and, desc, eq, ne } from "drizzle-orm";
import { leads, priceRules } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { getActiveServiceArea, NoActiveServiceAreaError } from "@/lib/geo";
import { isWindowService, type ServiceKey, type WindowPlace } from "@/lib/domain";
import { getSetting } from "@/lib/settings";
import type { PricingConfig, WelcomeOfferApplied } from "./engine";
import { civilDateIn, welcomeOfferFor } from "./welcome";
import { readTravelFees, WindowGridSchema, type TravelFees } from "./window-grid-schema";
import type { StoredWindowGrid, WindowGrid } from "./window-grid";

export type StoredGridRow = StoredWindowGrid & { id: string; updatedAt: Date };

/** Grille active d'une prestation de vitres ; null si aucune (ou invalide : signalée). */
export async function loadWindowGrid(db: DbOrTx, service: ServiceKey): Promise<StoredGridRow | null> {
  if (!isWindowService(service)) return null;
  const [row] = await db
    .select()
    .from(priceRules)
    .where(and(eq(priceRules.service, service), eq(priceRules.active, true)))
    .orderBy(desc(priceRules.createdAt))
    .limit(1);
  if (!row) return null;
  const parsed = WindowGridSchema.safeParse(row.surcharges);
  if (!parsed.success) {
    // Grille illisible : jamais de prix deviné, la demande passera « sur visite ».
    console.error("[pricing] Grille tarifaire invalide", { service, id: row.id });
    return null;
  }
  return { id: row.id, grid: parsed.data, minimumCents: row.minimumCents, updatedAt: row.updatedAt };
}

/** Remplace la grille active d'une prestation (l'ancienne est gardée, inactive). */
export async function saveWindowGrid(db: DbOrTx, service: ServiceKey, grid: WindowGrid, minimumCents: number): Promise<void> {
  if (!isWindowService(service)) throw new Error("Prestation de vitres attendue.");
  const valid = WindowGridSchema.parse(grid);
  if (!Number.isInteger(minimumCents) || minimumCents < 0) throw new RangeError("Minimum de facturation invalide.");
  await db.transaction(async (tx) => {
    await tx.update(priceRules).set({ active: false, updatedAt: new Date() }).where(and(eq(priceRules.service, service), eq(priceRules.active, true)));
    await tx.insert(priceRules).values({
      service,
      // Prix par vitre : le détail par type est dans `surcharges` (grille des vitres).
      unit: "piece",
      unitPriceCents: valid.articles.fenetres?.prixCents ?? 0,
      minimumCents,
      surcharges: valid,
      minutesPerUnit: valid.articles.fenetres?.minutes ?? null,
      active: true,
    });
  });
}

/** Frais de déplacement de la zone active (aucun si la zone n'existe pas). */
export async function loadTravelFees(db: DbOrTx): Promise<TravelFees> {
  try {
    return readTravelFees((await getActiveServiceArea(db)).travelFees);
  } catch (err) {
    if (err instanceof NoActiveServiceAreaError) return { tranches: [] };
    throw err;
  }
}

/** Réglages du moteur : TVA, plancher, équipe, crédit d'impôt, déplacement. */
export async function loadPricingConfig(db: DbOrTx): Promise<PricingConfig> {
  const [devis, travelFees] = await Promise.all([getSetting(db, "devis"), loadTravelFees(db)]);
  return {
    tvaMode: devis.tvaMode,
    tauxTvaParticulierBp: devis.tauxTvaParticulierBp,
    tauxTvaProBp: devis.tauxTvaProBp,
    plancherHoraireCents: devis.plancherHoraireCents,
    seuilDeuxAgentsMinutes: devis.seuilDeuxAgentsMinutes,
    sap: {
      actif: devis.sapActif,
      numeroDeclaration: devis.sapNumeroDeclaration,
      cooperative: devis.sapCooperative ? { nom: devis.sapCooperative, tauxTvaBp: devis.sapCooperativeTvaBp } : null,
    },
    travelFees,
  };
}

/**
 * Offre de bienvenue applicable à une demande, ou null : réglage actif, demande arrivée dans
 * les dates, lieu concerné, et contact qui n'a encore rien signé (1re intervention).
 */
export async function loadWelcomeOffer(
  db: DbOrTx,
  request: { leadId: string; contactId: string; receivedAt: Date; place: WindowPlace },
): Promise<WelcomeOfferApplied | null> {
  const offer = await getSetting(db, "offreBienvenue");
  if (!offer.active) return null;
  const [horaires, signed] = await Promise.all([
    getSetting(db, "horaires"),
    db
      .select({ id: leads.id })
      .from(leads)
      .where(and(eq(leads.contactId, request.contactId), ne(leads.id, request.leadId), eq(leads.status, "signe")))
      .limit(1),
  ]);
  return welcomeOfferFor(offer, {
    place: request.place,
    requestDate: civilDateIn(request.receivedAt, horaires.fuseau),
    returningClient: signed.length > 0,
  });
}
