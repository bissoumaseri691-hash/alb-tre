/**
 * Petites règles de référencement partagées par les pages du site. Fonctions PURES (testées).
 */

/** Longueur au-delà de laquelle Google coupe en général la description affichée. */
export const META_DESCRIPTION_MAX = 160;

/**
 * Description pour les moteurs : une phrase par groupe, chaque groupe donnant ses variantes de la
 * plus complète à la plus courte (un groupe vide est ignoré). Renvoie la combinaison la plus
 * complète qui tient en 160 caractères ; à défaut, les variantes les plus courtes, coupées au mot.
 */
export function metaDescription(groups: ReadonlyArray<readonly string[]>, max = META_DESCRIPTION_MAX): string {
  const used = groups.filter((g) => g.length > 0);
  // Essais dans l'ordre : on raccourcit d'abord les derniers groupes (les premiers portent le sens).
  const pick = new Array<number>(used.length).fill(0);
  const text = () => used.map((g, i) => g[pick[i]]).join(" ");
  for (;;) {
    const candidate = text();
    if (candidate.length <= max) return candidate;
    let i = used.length - 1;
    while (i >= 0 && pick[i] === used[i].length - 1) i--;
    if (i < 0) break;
    pick[i]++;
    for (let j = i + 1; j < used.length; j++) pick[j] = 0;
  }
  const shortest = used.map((g) => g[g.length - 1]).join(" ");
  if (shortest.length <= max) return shortest;
  const cut = shortest.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).trimEnd()}…`;
}

/** Numéro français au format international pour les données structurées (« +33750884591 ») ; sinon tel quel. */
export function internationalPhone(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d+]/g, "");
  if (/^0[1-9]\d{8}$/.test(digits)) return `+33${digits.slice(1)}`;
  if (/^\+33[1-9]\d{8}$/.test(digits)) return digits;
  if (/^0033[1-9]\d{8}$/.test(digits)) return `+${digits.slice(2)}`;
  return phone;
}
