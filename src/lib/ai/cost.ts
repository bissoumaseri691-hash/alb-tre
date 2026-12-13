/**
 * Coût d'un appel IA en micro-euros (1 € = 1 000 000 µ€), calculé en arithmétique exacte.
 *
 * Les tarifs sont exprimés en dollars US par million de jetons (« $/MTok ») :
 *   jetons × ($/MTok) = micro-dollars ; × taux USD→EUR = micro-euros.
 * Le résultat est arrondi à l'entier SUPÉRIEUR : on ne sous-estime jamais une dépense.
 * Les décimaux (0,1 ; 0,92…) sont convertis en fractions exactes pour éviter les
 * erreurs d'arrondi des flottants (1000 × 0,1 × 0,92 = 92,000000000001 en flottant).
 */

export type ModelPrice = { entreeUsdParMtok: number; sortieUsdParMtok: number };
export type TokenUsage = { inputTokens: number; outputTokens: number };

type Fraction = { num: bigint; den: bigint };

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TEN = BigInt(10);

/** Convertit un nombre décimal positif en fraction exacte (selon sa représentation décimale). */
function toFraction(value: number, label: string): Fraction {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} doit être un nombre fini positif ou nul (reçu : ${value})`);
  }
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value));
  if (!match) throw new RangeError(`${label} : représentation décimale inattendue (${String(value)})`);
  const [, intPart, fracPart = "", expPart] = match;
  const exponent = expPart ? Number(expPart) : 0;
  let num = BigInt(intPart + fracPart);
  let scale = fracPart.length - exponent; // valeur = num / 10^scale
  if (scale < 0) {
    num *= TEN ** BigInt(-scale);
    scale = 0;
  }
  return { num, den: TEN ** BigInt(scale) };
}

function assertTokenCount(value: number, label: string): bigint {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} doit être un entier positif ou nul (reçu : ${value})`);
  }
  return BigInt(value);
}

/** Coût exact en micro-euros, arrondi à l'entier supérieur. */
export function computeCostMicroEur(usage: TokenUsage, price: ModelPrice, usdEur: number): number {
  const inputTokens = assertTokenCount(usage.inputTokens, "inputTokens");
  const outputTokens = assertTokenCount(usage.outputTokens, "outputTokens");
  const inPrice = toFraction(price.entreeUsdParMtok, "entreeUsdParMtok");
  const outPrice = toFraction(price.sortieUsdParMtok, "sortieUsdParMtok");
  const rate = toFraction(usdEur, "tauxUsdEur");

  // (in × pIn + out × pOut) × taux, sur dénominateur commun.
  const numerator =
    (inputTokens * inPrice.num * outPrice.den + outputTokens * outPrice.num * inPrice.den) * rate.num;
  const denominator = inPrice.den * outPrice.den * rate.den;
  const quotient = numerator / denominator;
  const ceil = numerator % denominator === ZERO ? quotient : quotient + ONE;

  const result = Number(ceil);
  if (!Number.isSafeInteger(result)) throw new RangeError("Coût IA hors limites");
  return result;
}

export type ResolvedModelPrice = {
  price: ModelPrice;
  /**
   * `exact` : tarif du modèle trouvé ; `prefixe` : version datée d'un modèle configuré ;
   * `plus_cher` : modèle inconnu, on applique le tarif le plus cher configuré (jamais 0).
   */
  source: "exact" | "prefixe" | "plus_cher";
  matchedModel: string | null;
};

/**
 * Trouve le tarif d'un modèle dans `ia.prixModeles`.
 * Les candidats sont essayés dans l'ordre (ex. modèle renvoyé par l'API, puis modèle demandé).
 * Modèle inconnu : tarif le plus cher configuré (maximum séparé entrée/sortie), pour ne
 * jamais sous-estimer la dépense. Aucun tarif configuré : `null` (l'appel doit être refusé).
 */
export function resolveModelPrice(
  prices: Record<string, ModelPrice>,
  candidates: ReadonlyArray<string | null | undefined>,
): ResolvedModelPrice | null {
  const keys = Object.keys(prices);
  if (keys.length === 0) return null;
  const models = candidates.filter((c): c is string => typeof c === "string" && c.length > 0);

  for (const model of models) {
    if (Object.hasOwn(prices, model)) return { price: prices[model], source: "exact", matchedModel: model };
  }
  // Version datée (ex. « claude-haiku-5-5-20261001 ») d'un modèle configuré : préfixe le plus long.
  const byLength = [...keys].sort((a, b) => b.length - a.length);
  for (const model of models) {
    const key = byLength.find((k) => model.startsWith(`${k}-`));
    if (key) return { price: prices[key], source: "prefixe", matchedModel: key };
  }
  const all = Object.values(prices);
  return {
    price: {
      entreeUsdParMtok: Math.max(...all.map((p) => p.entreeUsdParMtok)),
      sortieUsdParMtok: Math.max(...all.map((p) => p.sortieUsdParMtok)),
    },
    source: "plus_cher",
    matchedModel: null,
  };
}

/**
 * Prix de la recherche sur internet de l'API Claude : 10 dollars pour 1 000 recherches, en plus
 * des jetons (documentation officielle « Web search tool », lue le 13 décembre 2026). Une
 * recherche en erreur n'est pas facturée.
 */
export const WEB_SEARCH_USD_PER_1000 = 10;

/** Coût des recherches, en micro-euros (arrondi au supérieur). */
export function computeWebSearchCostMicroEur(searches: number, usdEur: number): number {
  if (!Number.isInteger(searches) || searches < 0) throw new Error(`Nombre de recherches invalide : ${searches}`);
  // 1 recherche = 10 / 1 000 $ = 10 000 micro-dollars.
  return Math.ceil(searches * ((WEB_SEARCH_USD_PER_1000 * 1_000_000) / 1000) * usdEur);
}
