import { randomInt } from "node:crypto";

const LOWER = "abcdefghijkmnopqrstuvwxyz";
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGITS = "23456789";
const SYMBOLS = "-_.!@#%+=?";
const ALL = LOWER + UPPER + DIGITS + SYMBOLS;

/**
 * Mot de passe temporaire fort (aléa cryptographique, tirage sans biais) contenant au moins
 * une minuscule, une majuscule, un chiffre et un symbole — compatible avec les exigences
 * de mot de passe configurables dans Supabase. Caractères ambigus (l, 1, O, 0…) exclus.
 */
export function generateTemporaryPassword(length = 24, rand: (max: number) => number = randomInt): string {
  if (!Number.isInteger(length) || length < 12 || length > 72) {
    throw new Error("Longueur de mot de passe invalide (12 à 72).");
  }
  const pick = (set: string) => set[rand(set.length)];
  const chars = [pick(LOWER), pick(UPPER), pick(DIGITS), pick(SYMBOLS)];
  while (chars.length < length) chars.push(pick(ALL));
  // Mélange de Fisher-Yates pour ne pas laisser les classes imposées en tête.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}
