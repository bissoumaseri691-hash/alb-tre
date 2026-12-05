import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { serviceAreas, type ServiceArea } from "@/db/schema";
import type { DbOrTx } from "@/db/types";

/**
 * Zone desservie (table `service_areas`) : dépôt, rayon, communes incluses ou exclues.
 * Ces valeurs sont des réglages en base, modifiables dans « Réglages » ; rien n'est codé en dur
 * en dehors de la valeur de départ ci-dessous.
 */

/**
 * Valeur de DÉPART uniquement (écrite par `pnpm db:seed` si aucune zone n'existe), à remplacer
 * dans « Réglages » par l'adresse réelle du dépôt.
 * Coordonnées : centre de la commune de Melun (INSEE 77288) renvoyé par le géocodage de la
 * Géoplateforme (`q=Melun&type=municipality`, vérifié le 09/11/2026) : [2.655743, 48.541332].
 * Rayon : 25 km (SPEC « Contexte et objectifs »).
 */
export const DEFAULT_SERVICE_AREA = {
  name: "Zone principale",
  depotLabel: "Melun (77) — adresse du dépôt à préciser",
  depotLat: 48.541332,
  depotLng: 2.655743,
  radiusKm: 25,
  includedCitycodes: [] as string[],
  excludedCitycodes: [] as string[],
  travelFees: {} as Record<string, unknown>,
  active: true,
} satisfies typeof serviceAreas.$inferInsert;

export class NoActiveServiceAreaError extends Error {
  constructor() {
    super("Aucune zone desservie active : définissez-la dans « Réglages » (ou lancez `pnpm db:seed`).");
    this.name = "NoActiveServiceAreaError";
  }
}

/**
 * Zone active. S'il en existe plusieurs, la plus ancienne fait foi (ordre stable).
 * Lève `NoActiveServiceAreaError` si aucune zone n'est active : on ne devine jamais une zone.
 */
export async function getActiveServiceArea(db: DbOrTx): Promise<ServiceArea> {
  const rows = await db
    .select()
    .from(serviceAreas)
    .where(eq(serviceAreas.active, true))
    .orderBy(asc(serviceAreas.createdAt), asc(serviceAreas.id))
    .limit(1);
  if (rows.length === 0) throw new NoActiveServiceAreaError();
  return rows[0];
}

/** Insère la zone de départ si AUCUNE zone n'existe (n'écrase jamais une zone existante). */
export async function seedDefaultServiceArea(db: DbOrTx): Promise<void> {
  const existing = await db.select({ id: serviceAreas.id }).from(serviceAreas).limit(1);
  if (existing.length > 0) return;
  await db.insert(serviceAreas).values({
    ...DEFAULT_SERVICE_AREA,
    includedCitycodes: [],
    excludedCitycodes: [],
    travelFees: {},
  });
}

// ---------------------------------------------------------------------------
// Modification depuis « Réglages »
// ---------------------------------------------------------------------------

const citycode = z
  .string()
  .trim()
  .regex(/^(\d{5}|2[AB]\d{3})$/, "Code INSEE attendu (5 caractères, ex. 77288)");

/** Champs modifiables d'une zone (validation Zod avant écriture). */
export const ServiceAreaPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    depotLabel: z.string().trim().max(300).nullable(),
    depotLat: z.number().min(-90).max(90),
    depotLng: z.number().min(-180).max(180),
    radiusKm: z.number().positive().max(1000),
    includedCitycodes: z.array(citycode).max(500),
    excludedCitycodes: z.array(citycode).max(500),
    travelFees: z.record(z.string(), z.unknown()),
    active: z.boolean(),
  })
  .partial()
  .strict();

export type ServiceAreaPatch = z.infer<typeof ServiceAreaPatchSchema>;

/** Met à jour une zone après validation ; lève une erreur si la zone n'existe pas. */
export async function updateServiceArea(db: DbOrTx, id: string, patch: ServiceAreaPatch): Promise<ServiceArea> {
  const data = ServiceAreaPatchSchema.parse(patch);
  if (data.includedCitycodes) data.includedCitycodes = [...new Set(data.includedCitycodes)];
  if (data.excludedCitycodes) data.excludedCitycodes = [...new Set(data.excludedCitycodes)];
  const conflict = (data.includedCitycodes ?? []).find((c) => (data.excludedCitycodes ?? []).includes(c));
  if (conflict) throw new Error(`La commune ${conflict} ne peut pas être à la fois incluse et exclue.`);
  if (Object.keys(data).length === 0) {
    const [current] = await db.select().from(serviceAreas).where(eq(serviceAreas.id, id)).limit(1);
    if (!current) throw new Error("Zone desservie introuvable.");
    return current;
  }
  const [updated] = await db.update(serviceAreas).set(data).where(eq(serviceAreas.id, id)).returning();
  if (!updated) throw new Error("Zone desservie introuvable.");
  return updated;
}
