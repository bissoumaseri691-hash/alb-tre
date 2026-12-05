/** Valeur acceptée par `cn` : une classe, ou rien (`false`, `null`, `undefined`, chaîne vide). */
export type ClassValue = string | false | null | undefined;

/**
 * Assemble des classes CSS en ignorant les valeurs vides :
 * `cn("btn", active && "btn-primary", className)`.
 *
 * Pas de fusion des conflits Tailwind : les styles de base des composants sont dans
 * `@layer components` (globals.css), donc une classe utilitaire passée via `className`
 * l'emporte toujours sur eux.
 */
export function cn(...values: ClassValue[]): string {
  return values.filter((value): value is string => typeof value === "string" && value.length > 0).join(" ");
}
