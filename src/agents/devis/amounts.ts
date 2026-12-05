/**
 * Contrôle des montants cités par l'IA (SPEC « Agent 2 » : chaque montant cité dans le texte est
 * identique à celui du moteur ; sinon le texte est rejeté). Fonctions pures.
 *
 * Un « montant » est un nombre suivi (ou précédé) d'une unité monétaire : « 240 € »,
 * « 1 234,50 € », « 240,00 euros », « 240 EUR », « €240 ». Un nombre sans unité (« 6 fenêtres »,
 * « 2 personnes », « 10 % ») n'est pas un montant.
 */
import type { PricedQuote } from "@/lib/pricing";

/** Ce que le contrôle lit d'un devis du moteur (forme minimale de `PricedQuote`). */
export type AmountSource = Pick<PricedQuote, "totalHtCents" | "vatCents" | "totalTtcCents"> & {
  lines: ReadonlyArray<{ amountCents: number; unitPriceCents: number | null }>;
  taxCredit: { creditCents: number; resteAChargeCents: number } | null;
};

/** Entier, avec séparateurs de milliers (espace, espace insécable, point) ou sans, et décimales. */
const NUMBER = String.raw`(\d{1,3}(?:[   .]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)`;
const CURRENCY = String.raw`(?:€|euros?\b|eur\b)`;
const AFTER = new RegExp(String.raw`(?<![\d,.])${NUMBER}\s*${CURRENCY}`, "giu");
const BEFORE = new RegExp(String.raw`€\s*${NUMBER}`, "giu");

/** Nombre écrit à la française (ou avec un point décimal) → centimes ; null si illisible. */
export function amountTextToCents(text: string): number | null {
  const compact = text.replace(/[   ]/g, "");
  // « 1.234 » : point de milliers ; « 12.50 » : point décimal (1 ou 2 chiffres après).
  const normalized = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(compact) ? compact.replaceAll(".", "") : compact;
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(normalized);
  if (!match) return null;
  const euros = Number(match[1]);
  if (!Number.isSafeInteger(euros) || euros > 10_000_000) return null;
  return euros * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** Montants cités dans un texte, en centimes (dans l'ordre d'apparition). */
export function citedAmountsCents(text: string): number[] {
  const found: Array<{ index: number; end: number; cents: number | null }> = [];
  for (const m of text.matchAll(AFTER)) found.push({ index: m.index, end: m.index + m[0].length, cents: amountTextToCents(m[1]) });
  for (const m of text.matchAll(BEFORE)) {
    // Le « € » de « 240 € 75 » appartient déjà au montant « 240 € » : seul « €240 » compte ici.
    if (!found.some((f) => f.index <= m.index && m.index < f.end)) found.push({ index: m.index, end: m.index + m[0].length, cents: amountTextToCents(m[1]) });
  }
  // Un montant illisible compte comme un montant non autorisé (-1).
  return found.sort((a, b) => a.index - b.index).map((f) => f.cents ?? -1);
}

/**
 * Montants que le texte a le droit de citer : ceux du moteur (lignes, prix unitaires, totaux,
 * TVA, crédit d'impôt, reste à charge), en valeur absolue. « Visite nécessaire » : aucun.
 */
export function allowedAmountsCents(quote: AmountSource | null): Set<number> {
  const allowed = new Set<number>();
  if (!quote) return allowed;
  const add = (cents: number | null | undefined) => {
    if (typeof cents === "number" && cents !== 0) allowed.add(Math.abs(cents));
  };
  for (const line of quote.lines) {
    add(line.amountCents);
    add(line.unitPriceCents);
  }
  add(quote.totalHtCents);
  add(quote.vatCents);
  add(quote.totalTtcCents);
  add(quote.taxCredit?.creditCents);
  add(quote.taxCredit?.resteAChargeCents);
  return allowed;
}

/** Nombre de montants cités qui ne sortent pas du moteur (0 = texte conforme). */
export function countForeignAmounts(text: string, allowed: ReadonlySet<number>): number {
  return citedAmountsCents(text).filter((cents) => !allowed.has(cents)).length;
}
