import { eq, ilike, like, or, sql, type SQL } from "drizzle-orm";
import { contacts } from "@/db/schema";
import { normalizePhone } from "./normalize";

/**
 * Recherche d'un contact par texte libre, partagée par le pipeline et la liste des contacts :
 * prénom, nom (dans les deux ordres), société, ville, code postal, email ou téléphone
 * (numéro complet ou fragment de chiffres, quel que soit le format saisi).
 */

/** Ville et code postal à comparer (ceux de la demande, du contact, ou un repli entre les deux). */
export type SearchPlace = { city: SQL | typeof contacts.city; postcode: SQL | typeof contacts.postcode };

/** Échappe les jokers de LIKE (\ % _) : la recherche porte sur le texte saisi, littéralement. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Condition SQL de la recherche ; `undefined` si le texte est vide (aucun filtre). */
export function contactSearchCondition(raw: string, place: SearchPlace): SQL | undefined {
  const term = raw.replace(/\s+/g, " ").trim();
  if (!term) return undefined;
  const pattern = `%${escapeLike(term)}%`;
  const conditions: SQL[] = [
    ilike(contacts.firstName, pattern),
    ilike(contacts.lastName, pattern),
    ilike(contacts.companyName, pattern),
    ilike(place.city, pattern),
    ilike(sql`concat_ws(' ', ${contacts.firstName}, ${contacts.lastName})`, pattern),
    ilike(sql`concat_ws(' ', ${contacts.lastName}, ${contacts.firstName})`, pattern),
  ];

  // Email : comparé à la forme normalisée (minuscules, sans espaces).
  const emailTerm = term.toLowerCase().replace(/\s+/g, "");
  if (emailTerm.length >= 3) conditions.push(like(contacts.emailNormalized, `%${escapeLike(emailTerm)}%`));

  // Téléphone : numéro complet normalisé en E.164, ou fragment de chiffres (« 06 12 » → +33612…).
  if (/^[\d\s.+()-]+$/.test(term)) {
    const digits = term.replace(/\D/g, "");
    const e164 = normalizePhone(term);
    if (e164) conditions.push(eq(contacts.phoneE164, e164));
    if (/^\d{2,5}$/.test(digits)) conditions.push(like(place.postcode, `${digits}%`));
    if (digits.length >= 4) {
      if (term.trim().startsWith("+")) conditions.push(like(contacts.phoneE164, `+${digits}%`));
      else if (digits.startsWith("0")) conditions.push(like(contacts.phoneE164, `+33${digits.slice(1)}%`));
      conditions.push(like(contacts.phoneE164, `%${digits}%`));
    }
  }
  return or(...conditions);
}
