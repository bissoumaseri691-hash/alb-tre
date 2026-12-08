/**
 * Identité visuelle de la société dans le tableau de bord (fonctions pures, testées).
 *
 * La couleur principale est un réglage en base (`societe.couleurPrincipale`), donc une valeur
 * SAISIE : elle est validée (code hexadécimal uniquement — jamais injectée telle quelle dans
 * un attribut `style`) puis déclinée en variables CSS qui garantissent un contraste lisible,
 * quelle que soit la couleur choisie :
 *
 * | Variable             | Rôle                                                              |
 * | -------------------- | ----------------------------------------------------------------- |
 * | `--brand`            | la couleur de la société (fonds : bouton principal, pastilles)     |
 * | `--brand-foreground` | texte posé SUR `--brand` (blanc ou encre foncée, le plus lisible)  |
 * | `--brand-ink`        | la couleur de la société utilisable en TEXTE sur fond clair        |
 * | `--ring`             | contour de focus (toujours visible sur fond clair)                 |
 *
 * Les valeurs par défaut de ces variables sont dans `src/app/globals.css`.
 */
import type { CSSProperties } from "react";

/** Couleur par défaut de l'application : Encre de la charte (même valeur que `--brand` dans globals.css). */
export const DEFAULT_BRAND_COLOR = "#1c2b3a";

/** Encre très foncée posée sur une couleur de société claire (plus sombre que `--foreground` : contraste garanti). */
const INK = "#0f172a";
const WHITE = "#ffffff";
/** Surfaces claires sur lesquelles `--brand-ink` doit rester lisible (carte, fond de page). */
const LIGHT_SURFACES = [WHITE, "#fbf9f5", "#f3efe7"] as const;

/** Contraste minimal d'un texte (WCAG 2.2 AA). */
const TEXT_CONTRAST = 4.5;
/** En dessous, la couleur se confond avec une carte blanche : elle est inutilisable. */
const MIN_CONTRAST_ON_WHITE = 1.3;
/** Part de blanc de la teinte douce (`bg-brand-soft` dans globals.css : 12 % de couleur). */
const SOFT_WHITE_SHARE = 0.88;

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

type Rgb = readonly [number, number, number];

/** Vrai pour « #abc » ou « #aabbcc » (casse indifférente, espaces autour tolérés). */
export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_RE.test(value.trim());
}

/**
 * Couleur de la société validée : code hexadécimal à six chiffres en minuscules, ou la
 * couleur neutre par défaut si la valeur est absente ou invalide (y compris toute tentative
 * d'injection CSS).
 */
export function resolveBrandColor(value: string | null | undefined): string {
  if (!isHexColor(value)) return DEFAULT_BRAND_COLOR;
  const hex = value.trim().toLowerCase();
  if (hex.length === 7) return hex;
  const [, r, g, b] = hex;
  return `#${r}${r}${g}${g}${b}${b}`;
}

function toRgb(hex: string): Rgb {
  const full = resolveBrandColor(hex);
  return [Number.parseInt(full.slice(1, 3), 16), Number.parseInt(full.slice(3, 5), 16), Number.parseInt(full.slice(5, 7), 16)];
}

function toHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;
}

/** Mélange deux couleurs : `share` = part de la seconde (0 = première, 1 = seconde). */
function mix(a: string, b: string, share: number): string {
  const [ra, ga, ba] = toRgb(a);
  const [rb, gb, bb] = toRgb(b);
  return toHex([ra + (rb - ra) * share, ga + (gb - ga) * share, ba + (bb - ba) * share]);
}

/** Luminance relative (WCAG 2.x), de 0 (noir) à 1 (blanc). */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Rapport de contraste WCAG entre deux couleurs hexadécimales (de 1 à 21). */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Teinte douce : même calcul que `bg-brand-soft` (sert à vérifier le contraste de l'encre). */
function softTint(brand: string): string {
  return mix(brand, WHITE, SOFT_WHITE_SHARE);
}

/**
 * Assombrit la couleur (même teinte) jusqu'à ce qu'elle soit lisible en texte sur toutes les
 * surfaces claires de l'interface, teinte douce comprise.
 */
function readableInk(brand: string): string {
  const surfaces = [...LIGHT_SURFACES, softTint(brand)];
  for (let step = 0; step <= 25; step += 1) {
    const candidate = mix(brand, "#000000", step * 0.04);
    if (surfaces.every((surface) => contrastRatio(candidate, surface) >= TEXT_CONTRAST)) return candidate;
  }
  return INK;
}

export type BrandCssVariables = {
  "--brand": string;
  "--brand-foreground": string;
  "--brand-ink": string;
  "--ring": string;
};

/**
 * Variables CSS de marque à poser sur la racine du tableau de bord.
 *
 * - valeur invalide → couleur neutre par défaut ;
 * - couleur quasi blanche (invisible sur une carte) → couleur neutre par défaut ;
 * - `--brand-foreground` : blanc si le contraste suffit, sinon la plus lisible des deux encres ;
 * - `--brand-ink` et `--ring` : la couleur, assombrie si nécessaire pour atteindre 4,5:1.
 */
export function brandCssVariables(value: string | null | undefined): BrandCssVariables {
  const resolved = resolveBrandColor(value);
  const brand = contrastRatio(resolved, WHITE) < MIN_CONTRAST_ON_WHITE ? DEFAULT_BRAND_COLOR : resolved;
  const onWhite = contrastRatio(WHITE, brand);
  const foreground = onWhite >= TEXT_CONTRAST || onWhite >= contrastRatio(INK, brand) ? WHITE : INK;
  const ink = readableInk(brand);
  return { "--brand": brand, "--brand-foreground": foreground, "--brand-ink": ink, "--ring": ink };
}

/** Même chose, typé pour un attribut `style` React. */
export function brandStyle(value: string | null | undefined): CSSProperties {
  return brandCssVariables(value) as CSSProperties;
}

// ---------------------------------------------------------------------------
// Nom de la société
// ---------------------------------------------------------------------------

/** Libellé neutre affiché tant que le nom de la société n'est pas renseigné. */
export const COMPANY_NAME_FALLBACK = "Espace de gestion";

/** Vrai si le nom a été renseigné (ni vide, ni valeur de remplacement « [NOM_SOCIETE] »). */
export function isCompanyNameConfigured(name: string | null | undefined): boolean {
  const trimmed = (name ?? "").trim();
  return trimmed.length > 0 && !/^\[.*\]$/.test(trimmed);
}

/** Nom affiché dans la coquille : le nom de la société, ou un libellé neutre. */
export function companyDisplayName(name: string | null | undefined, fallback = COMPANY_NAME_FALLBACK): string {
  return isCompanyNameConfigured(name) ? (name ?? "").trim() : fallback;
}
