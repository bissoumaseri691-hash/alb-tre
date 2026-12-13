/**
 * « de » devant un nom propre, contracté ou élidé : « d'Albâtre », « du Fournil » (Le Fournil),
 * « des Ateliers Martin » (Les Ateliers Martin), « de Propreté Plus ». Le nom de la société vient
 * des réglages ; sans cela, les messages écriraient « de Albâtre ». Le « h » n'est pas élidé
 * (aspiré ou muet, on ne peut pas le savoir pour un nom propre).
 */
export function withDe(name: string): string {
  const n = name.trim();
  const article = /^(le|les)\s+(.+)$/i.exec(n);
  if (article) return `${article[1].toLowerCase() === "le" ? "du" : "des"} ${article[2]}`;
  return /^[aeiouyàâäéèêëîïôöùûüœæ]/i.test(n) ? `d'${n}` : `de ${n}`;
}
