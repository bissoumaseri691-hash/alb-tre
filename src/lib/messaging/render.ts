/**
 * Rendu des modèles de messages : remplace `{{variable}}` par sa valeur, en TEXTE BRUT.
 *
 * Garde-fous :
 * - une variable utilisée dans le texte mais absente de la liste autorisée => erreur ;
 * - une variable autorisée et utilisée mais sans valeur => erreur (jamais de « {{prenom}} » envoyé) ;
 * - une accolade mal formée => erreur ;
 * - les valeurs (souvent saisies par le client) ne sont jamais réinterprétées : une valeur
 *   contenant « {{x}} » ou du HTML est insérée telle quelle, sur une seule ligne.
 */

export class TemplateRenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TemplateRenderError";
  }
}

const PLACEHOLDER_RE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
const EMPTY_MARK = "\u0000";

/** Variables utilisées dans un texte de modèle (sans doublon, dans l'ordre d'apparition). */
export function extractTemplateVariables(body: string): string[] {
  const seen = new Set<string>();
  for (const match of body.matchAll(PLACEHOLDER_RE)) seen.add(match[1]);
  return [...seen];
}

/** Variables utilisées mais non autorisées (pour valider un modèle à l'enregistrement). */
export function findUnknownTemplateVariables(body: string, allowed: readonly string[]): string[] {
  return extractTemplateVariables(body).filter((name) => !allowed.includes(name));
}

/** Valeur insérée en texte brut : une seule ligne, sans caractères de contrôle. */
function toPlainValue(value: string): string {
  return value
    .replace(/[\u0000-\u001F\u007F\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function renderTemplate(
  body: string,
  variables: Record<string, string>,
  allowed: readonly string[],
): string {
  const withoutPlaceholders = body.replace(PLACEHOLDER_RE, "");
  if (/\{\{|\}\}/.test(withoutPlaceholders)) {
    throw new TemplateRenderError("Modèle mal formé : accolades « {{ }} » non fermées ou nom de variable invalide.");
  }

  for (const name of extractTemplateVariables(body)) {
    if (!allowed.includes(name)) {
      throw new TemplateRenderError(`Variable non autorisée dans le modèle : « ${name} ».`);
    }
    const value = Object.hasOwn(variables, name) ? variables[name] : undefined;
    if (typeof value !== "string") {
      throw new TemplateRenderError(`Valeur manquante pour la variable « ${name} ».`);
    }
  }

  // Remplacement en une seule passe : une valeur n'est jamais relue comme un modèle.
  // Une valeur vide (ex. prénom inconnu) laisse un marqueur, puis on retouche les espaces
  // pour éviter « Bonjour , » ou « pour  chez ». Le marqueur (caractère nul) ne peut pas venir
  // d'une valeur : toPlainValue retire les caractères de contrôle.
  const rendered = body
    .replaceAll(EMPTY_MARK, "")
    .replace(PLACEHOLDER_RE, (_match, name: string) => toPlainValue(variables[name]) || EMPTY_MARK);
  return rendered
    .replace(/[ \t]+\u0000(?=[ \t]*(?:[,.;:!?)\n]|$))/g, "")
    .replace(/[ \t]+\u0000[ \t]+/g, " ")
    .replaceAll(EMPTY_MARK, "");
}
