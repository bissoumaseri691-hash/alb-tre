/**
 * Calculs d'argent du moteur de prix : centimes ENTIERS uniquement, jamais de flottant pour un
 * montant (CLAUDE.md). Les pourcentages sont en points de base (10 000 = 100 %).
 */

export const BP_ONE = 10_000;

/** Arrondi au plus proche, demi vers le haut en valeur absolue (0,5 centime → 1 centime). */
export function roundHalfUp(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value));
}

/** `amountCents × bp / 10 000`, arrondi au centime. */
export function applyBp(amountCents: number, bp: number): number {
  if (!Number.isInteger(amountCents) || !Number.isInteger(bp)) throw new RangeError("Montant et taux entiers attendus.");
  return roundHalfUp((amountCents * bp) / BP_ONE);
}

/** Arrondi à l'euro le plus proche (demi vers le haut). */
export function roundToEuro(cents: number): number {
  return roundHalfUp(cents / 100) * 100;
}

/** « 1 234,56 € » (calcul entier, sans flottant). */
export function formatEuros(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const euros = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(Math.trunc(abs / 100));
  return `${sign}${euros},${String(abs % 100).padStart(2, "0")} €`;
}

/** « 12,5 » ou « 12 » (pourcentage lisible) depuis des points de base. */
export function formatPercent(bp: number): string {
  const value = bp / 100;
  return `${Number.isInteger(value) ? value : value.toFixed(2).replace(/0+$/, "").replace(".", ",")} %`;
}

/** « 12,50 » ou « 12 » saisi en euros → centimes ; null si invalide (pas de flottant : lecture du texte). */
export function parseEurosToCents(text: string): number | null {
  const clean = text.replace(/\s|€/g, "").replace(",", ".");
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(clean);
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** « 12,5 » (pour cent) → points de base ; null si invalide. */
export function parsePercentToBp(text: string): number | null {
  const clean = text.replace(/\s|%/g, "").replace(",", ".");
  const match = /^(\d{1,4})(?:\.(\d{1,2}))?$/.exec(clean);
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** « 12,50 », « -6 », « 1 234,56 », « 12.5 » → centimes signés ; null si illisible. */
export function parseSignedEurosToCents(text: string): number | null {
  const trimmed = text.replace(/[\s\u00A0\u202F€]/g, "");
  const negative = /^[-−]/.test(trimmed);
  const cents = parseEurosToCents(trimmed.replace(/^[-−]/, ""));
  if (cents === null) return null;
  return negative ? -cents : cents;
}

/** Centimes → « 12,50 » ou « -6,00 » (champ de saisie, sans symbole). */
export function centsToInputText(cents: number): string {
  const abs = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.trunc(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
}
