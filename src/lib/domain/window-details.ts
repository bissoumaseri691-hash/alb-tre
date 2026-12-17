/**
 * Validation du détail des vitres enregistré sur une demande (`leads.options.vitres`).
 * Séparé de `windows.ts` pour que le navigateur ne charge pas Zod avec le formulaire.
 */
import { z } from "zod";
import {
  WINDOW_COUNT_MAX,
  WINDOW_EXTRAS,
  WINDOW_FREQUENCIES,
  WINDOW_HEIGHTS,
  WINDOW_ITEMS,
  WINDOW_LAST_CLEANED,
  WINDOW_PLACES,
  WINDOW_SIDES,
  WINDOW_VERANDAS,
  type WindowDetails,
  type WindowItem,
} from "./windows";

const count = z.number().int().min(0).max(WINDOW_COUNT_MAX);

export const WindowDetailsSchema = z.object({
  lieu: z.enum(WINDOW_PLACES),
  quantites: z.object(Object.fromEntries(WINDOW_ITEMS.map((item) => [item, count.optional()])) as Record<WindowItem, z.ZodOptional<typeof count>>),
  cotes: z.enum(WINDOW_SIDES).optional(),
  hauteur: z.enum(WINDOW_HEIGHTS).optional(),
  dernierNettoyage: z.enum(WINDOW_LAST_CLEANED).optional(),
  frequence: z.enum(WINDOW_FREQUENCIES).optional(),
  options: z.array(z.enum(WINDOW_EXTRAS)).max(WINDOW_EXTRAS.length),
  veranda: z.enum(WINDOW_VERANDAS).optional(),
});

/**
 * Indications d'un formulaire COURT (formulaire instantané Meta) : lieu et fréquence souhaitée,
 * sans détail par type de vitre. Enregistrées dans `leads.options.indications`.
 */
export const WindowHintsSchema = z.object({
  lieu: z.enum(WINDOW_PLACES).optional(),
  frequence: z.enum(WINDOW_FREQUENCIES).optional(),
});
export type WindowHints = z.infer<typeof WindowHintsSchema>;

/** Indications d'une demande (`leads.options.indications`) ; vides si absentes ou invalides. */
export function readWindowHints(options: unknown): WindowHints {
  if (typeof options !== "object" || options === null) return {};
  const parsed = WindowHintsSchema.safeParse((options as { indications?: unknown }).indications);
  return parsed.success ? parsed.data : {};
}

/** Lit le détail des vitres d'une demande (`leads.options`) ; null s'il est absent ou invalide. */
export function readWindowDetails(options: unknown): WindowDetails | null {
  if (typeof options !== "object" || options === null) return null;
  const parsed = WindowDetailsSchema.safeParse((options as { vitres?: unknown }).vitres);
  return parsed.success ? parsed.data : null;
}

// Le schéma et le type écrit à la main doivent rester identiques.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _sameShape: Same<z.infer<typeof WindowDetailsSchema>, WindowDetails> = true;
void _sameShape;
