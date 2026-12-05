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

export type SmsSize = {
  /** `gsm7` : 160 caractères par SMS seul ; `unicode` : 70 (un seul caractère hors alphabet suffit). */
  encoding: "gsm7" | "unicode";
  /** Unités consommées : caractères GSM (ceux de l'extension comptent double) ou unités UTF-16. */
  units: number;
  /** Nombre de SMS facturés (un message long est découpé : 153 / 67 unités par morceau). */
  segments: number;
};

/** Taille d'un SMS : encodage, unités et nombre de SMS facturés. */
export function smsSize(text: string): SmsSize {
  if (isGsm7(text)) {
    let units = 0;
    for (const char of text) units += GSM7_EXTENSION.includes(char) ? 2 : 1;
    return { encoding: "gsm7", units, segments: units === 0 ? 0 : units <= 160 ? 1 : Math.ceil(units / 153) };
  }
  const units = text.length;
  return { encoding: "unicode", units, segments: units <= 70 ? 1 : Math.ceil(units / 67) };
}
