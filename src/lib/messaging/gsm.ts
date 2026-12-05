/**
 * Alphabet GSM 03.38 (table de base + extension). Un SMS entièrement GSM-7 tient 160 caractères
 * par segment ; un seul caractère hors alphabet (ex. « ç », « ê », « ô ») force l'Unicode
 * (70 caractères par segment). On n'active l'Unicode chez Brevo que si nécessaire.
 */
const GSM7_BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?" +
  "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM7_EXTENSION = "^{}\\[~]|€\f";
const GSM7 = new Set([...GSM7_BASIC, ...GSM7_EXTENSION]);

export function isGsm7(text: string): boolean {
  for (const char of text) if (!GSM7.has(char)) return false;
  return true;
}
