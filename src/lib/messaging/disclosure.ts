/**
 * Transparence IA (AI Act, article 50) : tout message automatique commence par
 * « Assistant automatique de <nom de la société> ». Garde-fou appliqué à CHAQUE email
 * et SMS sortant, même si le modèle l'oublie ou si un humain l'a retiré en le modifiant.
 */

export function aiDisclosurePrefix(companyName: string): string {
  return `Assistant automatique de ${companyName.trim()}`;
}

function comparable(text: string): string {
  return text.normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase("fr-FR");
}

/**
 * Renvoie le texte inchangé s'il commence déjà par la mention (casse et espaces de tête ignorés),
 * sinon le préfixe par « Assistant automatique de <société> : ».
 */
export function ensureAiDisclosure(text: string, companyName: string): string {
  const prefix = aiDisclosurePrefix(companyName);
  if (comparable(text).startsWith(comparable(prefix))) return text;
  return `${prefix} : ${text.trimStart()}`;
}
