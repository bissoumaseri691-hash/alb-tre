/**
 * Paramètres d'URL utiles à l'origine d'une demande. Sans dépendance : chargé aussi par le
 * navigateur (src/components/site/origin-fields.tsx), sans Zod.
 */
export const UTM_KEYS = ["source", "medium", "campaign", "term", "content"] as const;
export type UtmKey = (typeof UTM_KEYS)[number];

/** Paramètres posés par les régies sur un clic publicitaire : seule la régie est retenue. */
export const AD_CLICK_PARAMS: Record<string, "google" | "meta" | "microsoft"> = {
  gclid: "google",
  gbraid: "google",
  wbraid: "google",
  fbclid: "meta",
  msclkid: "microsoft",
};
