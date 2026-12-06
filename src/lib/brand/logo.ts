/**
 * Charte Albâtre (« Logo Albâtre.pdf » du dirigeant) : couleurs et dessin du logo, en un seul
 * endroit. Utilisé par le logo du site (SVG React, `components/site/logo.tsx`) et par le PDF des
 * devis (tracé vectoriel pdf-lib) : le dessin reste identique partout et net à toute taille.
 */

export const BRAND = {
  /** Encre : logo, titres, textes. */
  ink: "#1C2B3A",
  /** Ardoise : facettes, fonds secondaires. */
  slate: "#3C4956",
  /** Albâtre : fonds, papier. */
  paper: "#F3EFE7",
  /** Veine : accent, jamais en texte sur fond clair. */
  vein: "#C9A46B",
} as const;

/** Couleurs de la maison selon le fond : `ink` sur fond clair, `paper` sur fond Encre. */
export const LOGO_TONES = {
  ink: { roofLeft: "#67717C", roofRight: BRAND.slate, body: BRAND.ink },
  paper: { roofLeft: "#FFFFFF", roofRight: "#DDD6C8", body: BRAND.paper },
} as const;

export type LogoTone = keyof typeof LOGO_TONES;

/**
 * Maison du logo, proportions du dessin d'origine : 268 × 281 (toit 105, corps 176), traversée
 * par la « veine » dorée (trait sans remplissage).
 */
export const LOGO_MARK = {
  width: 268,
  height: 281,
  roofLeft: "M0 105 L134 0 L134 105 Z",
  roofRight: "M134 0 L268 105 L134 105 Z",
  body: "M0 105 H268 V281 H0 Z",
  vein: "M0 231 C 62 222, 104 199, 152 182 S 236 158, 268 154",
  veinWidth: 10,
} as const;
