/**
 * Mention « Assistant automatique de <société> » (AI Act, article 50).
 *
 * Décision du dirigeant du 13 décembre 2026 (« le client veut un humain ») : AUCUN message ne
 * porte plus cette mention. Ce que dit l'article 50 : informer une personne qu'elle échange avec
 * un système d'IA. Ici, aucun client n'échange avec une IA : les messages automatiques sont des
 * modèles fixes rédigés par l'équipe, et le seul texte écrit par l'IA (message d'accompagnement
 * d'un devis) ne part qu'après relecture et validation par une personne. `stripAiDisclosure`
 * retire donc la mention partout, y compris des modèles et brouillons écrits avant ce choix.
 *
 * Si un jour un texte écrit par l'IA part sans relecture humaine, ou si une IA converse avec un
 * client (chat, WhatsApp), la mention redevient obligatoire pour ces messages :
 * `ensureAiDisclosure` est gardée pour ce cas.
 */

export function aiDisclosurePrefix(companyName: string): string {
  return `Assistant automatique de ${companyName.trim()}`;
}

function comparable(text: string): string {
  return text.normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase("fr-FR");
}

/**
 * Renvoie le texte inchangé s'il commence déjà par la mention (casse et espaces de tête ignorés),
 * sinon le préfixe par « Assistant automatique de <société> : ». Plus utilisé à l'envoi (voir
 * plus haut) ; réservé à un futur message écrit par l'IA sans relecture.
 */
export function ensureAiDisclosure(text: string, companyName: string): string {
  const prefix = aiDisclosurePrefix(companyName);
  if (comparable(text).startsWith(comparable(prefix))) return text;
  return `${prefix} : ${text.trimStart()}`;
}

/** « Assistant automatique de <nom quelconque> : » en tête (ancien nom de la société compris). */
const DISCLOSURE_RE = /^\s*assistant automatique de [^:\n]{1,80}?\s*:\s*/i;

/**
 * Retire la mention en tête du texte, puis remet la majuscule : « Assistant automatique de
 * Albâtre : bonjour Marie, » devient « Bonjour Marie, ». Texte sans mention : inchangé.
 */
export function stripAiDisclosure(text: string): string {
  const m = DISCLOSURE_RE.exec(text);
  if (!m) return text;
  const rest = text.slice(m[0].length);
  return rest.charAt(0).toLocaleUpperCase("fr-FR") + rest.slice(1);
}
