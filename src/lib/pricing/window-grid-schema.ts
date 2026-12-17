/**
 * Validation Zod de la grille des vitres (lecture et écriture de `price_rules.surcharges`).
 * Serveur seulement (Zod n'est pas chargé par le navigateur).
 */
import { z } from "zod";
import { SOILING_LEVELS, WINDOW_FREQUENCIES, WINDOW_HEIGHTS, WINDOW_ITEMS, WINDOW_SIDES } from "@/lib/domain";
import type { WindowGrid } from "./window-grid";

const cents = z.number().int().min(0).max(10_000_000);
/** Points de base : de 0 à 1 000 % (10 000 = 100 %). */
const bp = z.number().int().min(0).max(100_000);

const ArticleSchema = z.object({ prixCents: cents, minutes: z.number().min(0).max(600) });

function record<K extends string, S extends z.ZodType>(keys: readonly K[], schema: S) {
  return z.object(Object.fromEntries(keys.map((k) => [k, schema])) as Record<K, S>);
}

export const WindowGridSchema = z.object({
  articles: record(WINDOW_ITEMS, ArticleSchema.nullable()),
  cotesBp: record(WINDOW_SIDES, bp),
  salissureBp: record(SOILING_LEVELS, bp),
  petitsCarreauxBp: bp,
  encadrementsBp: bp,
  veranda: ArticleSchema.nullable(),
  hauteurBp: record(WINDOW_HEIGHTS, bp.nullable()),
  etageSansAscenseur: z.object({ aPartirDe: z.number().int().min(0).max(100), parEtageCents: cents }),
  frequenceRemiseBp: record(WINDOW_FREQUENCIES, z.number().int().min(0).max(10_000)),
  visiteAuDelaDeVitres: z.number().int().min(1).max(100_000).nullable(),
  // Ajouts du 8 décembre 2026 : facultatifs, les grilles enregistrées avant restent lisibles.
  finDeChantierBp: bp.optional(),
  minimumPonctuelCents: cents.nullable().optional(),
  // Ajouts du 17 décembre 2026 : toit de véranda.
  verandaToit: ArticleSchema.nullable().optional(),
  verandaToitGrande: ArticleSchema.nullable().optional(),
  remiseDesLe2ePassage: z.boolean().optional(),
});

// Le schéma et le type écrit à la main doivent rester identiques.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _sameShape: Same<z.infer<typeof WindowGridSchema>, WindowGrid> = true;
void _sameShape;

/** Frais de déplacement (`service_areas.travel_fees`) : tranches de distance croissantes. */
export const TravelFeesSchema = z.object({
  tranches: z
    .array(z.object({ jusquaKm: z.number().positive().max(500), montantCents: cents }))
    .max(10)
    .refine((t) => t.every((x, i) => i === 0 || x.jusquaKm > t[i - 1].jusquaKm), "Tranches de distance croissantes attendues."),
});
export type TravelFees = z.infer<typeof TravelFeesSchema>;

/** Frais de déplacement enregistrés ; absents ou invalides : aucun frais. */
export function readTravelFees(value: unknown): TravelFees {
  const parsed = TravelFeesSchema.safeParse(value);
  return parsed.success ? parsed.data : { tranches: [] };
}
