/**
 * Numérotation continue des devis validés : « D2026-0001 », « D2026-0002 »…
 *
 * Le compteur est le réglage `numerotation` (préfixe, année, dernier numéro). Il n'avance QUE
 * dans la transaction de validation, sous verrou de ligne : deux validations simultanées
 * attendent l'une l'autre, et une validation annulée (erreur, rollback) rend son numéro. Pas de
 * trou, pas de doublon (index unique `quotes_number_uq` en dernier rempart). Remise à 1 chaque
 * année (fuseau des réglages Horaires).
 */
import { eq } from "drizzle-orm";
import { settings } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { NumerotationSettingsSchema, SETTINGS_DEFAULTS, getSetting } from "@/lib/settings";

export function formatQuoteNumber(prefix: string, year: number, n: number): string {
  return `${prefix}${year}-${String(n).padStart(4, "0")}`;
}

/** Année civile de la date dans le fuseau donné (un devis validé le 31 décembre à 23 h 30 à Paris compte pour cette année-là). */
export function yearIn(date: Date, timeZone: string): number {
  return Number(new Intl.DateTimeFormat("fr-FR", { timeZone, year: "numeric" }).format(date));
}

/** Attribue le numéro suivant. À appeler DANS la transaction qui valide le devis. */
export async function takeNextQuoteNumber(tx: DbOrTx, now: Date): Promise<string> {
  // La ligne doit exister pour être verrouillée (sinon deux transactions liraient la valeur par défaut).
  await tx.insert(settings).values({ key: "numerotation", value: SETTINGS_DEFAULTS.numerotation }).onConflictDoNothing();
  const [row] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, "numerotation")).for("update");
  const current = NumerotationSettingsSchema.parse(row?.value);
  const { fuseau } = await getSetting(tx, "horaires");
  const year = yearIn(now, fuseau);
  if (current.annee !== null && year < current.annee) {
    // Horloge en retard sur la dernière numérotation (ou réglage erroné) : jamais de numéro réutilisé.
    throw new Error(`Numérotation des devis : année ${year} antérieure à la dernière année numérotée (${current.annee}).`);
  }
  const next = current.annee === year ? current.dernier + 1 : 1;
  await tx
    .update(settings)
    .set({ value: { ...current, annee: year, dernier: next }, updatedAt: now })
    .where(eq(settings.key, "numerotation"));
  return formatQuoteNumber(current.prefixe, year, next);
}
