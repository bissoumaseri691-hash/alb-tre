import { parsePhoneNumberFromString } from "libphonenumber-js";

/**
 * Normalisation des coordonnées, pour détecter un même client arrivé par deux canaux
 * et pour hacher la liste d'opposition. Une seule implémentation dans tout le code.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Email en minuscules, sans espaces ; null si invalide. */
export function normalizeEmail(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const email = raw.trim().toLowerCase().replace(/\s+/g, "");
  return EMAIL_RE.test(email) ? email : null;
}

/** Téléphone au format E.164 (+33612345678), pays par défaut : France. null si invalide. */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const parsed = parsePhoneNumberFromString(raw.trim(), "FR");
  if (!parsed || !parsed.isValid()) return null;
  return parsed.number;
}

/** Vrai si le numéro est un mobile (SMS possible). */
export function isMobilePhone(e164: string | null | undefined): boolean {
  if (!e164) return false;
  const parsed = parsePhoneNumberFromString(e164);
  const type = parsed?.getType();
  // Sans métadonnées complètes, getType() peut être indéfini : on se rabat sur les préfixes FR 06/07.
  if (type) return type === "MOBILE" || type === "FIXED_LINE_OR_MOBILE";
  return /^\+33[67]\d{8}$/.test(e164);
}

/** Masque pour l'affichage et les journaux : j***@exemple.fr */
export function maskEmail(email: string | null | undefined): string {
  if (!email) return "";
  const [user, domain] = email.split("@");
  if (!domain) return "***";
  return `${user.slice(0, 1)}***@${domain}`;
}

/** Masque pour l'affichage et les journaux : +33 6 ** ** ** 78 */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "***";
  return `${phone.slice(0, 4)}******${digits.slice(-2)}`;
}

/** Prénom seul, pour les notifications (jamais le nom complet). */
export function firstNameOnly(firstName: string | null | undefined, fullName?: string | null): string | null {
  const source = (firstName ?? fullName ?? "").trim();
  if (!source) return null;
  return source.split(/\s+/)[0];
}
