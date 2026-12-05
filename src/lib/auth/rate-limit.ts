/**
 * Limiteur de tentatives en mémoire (fenêtre glissante), pur et testable.
 *
 * Pourquoi : la connexion passe par une Server Action, donc Supabase Auth voit l'IP du
 * serveur et non celle du visiteur ; ses limites par IP ne freinent plus un attaquant
 * isolé. Ce limiteur ajoute un frein par IP et par compte. Il est propre à chaque instance
 * du serveur (protection « au mieux ») ; les limites de Supabase restent actives.
 */
export type RateLimiter = {
  /** Enregistre une tentative pour chaque clé ; `false` si l'une d'elles dépasse la limite. */
  consume(keys: readonly string[]): boolean;
  reset(key: string): void;
};

export function createRateLimiter(opts: {
  limit: number;
  windowMs: number;
  now?: () => number;
  /** Borne mémoire : au-delà, les clés les plus anciennes sont oubliées. */
  maxKeys?: number;
}): RateLimiter {
  const now = opts.now ?? (() => Date.now());
  const maxKeys = opts.maxKeys ?? 10_000;
  const hits = new Map<string, number[]>();

  function recent(key: string, at: number): number[] {
    const list = (hits.get(key) ?? []).filter((t) => at - t < opts.windowMs);
    if (list.length === 0) hits.delete(key);
    return list;
  }

  return {
    consume(keys) {
      const at = now();
      const lists = keys.map((key) => [key, recent(key, at)] as const);
      const blocked = lists.some(([, list]) => list.length >= opts.limit);
      if (!blocked) {
        for (const [key, list] of lists) {
          hits.delete(key);
          hits.set(key, [...list, at]);
        }
        while (hits.size > maxKeys) {
          const oldest = hits.keys().next().value;
          if (oldest === undefined) break;
          hits.delete(oldest);
        }
      }
      return !blocked;
    },
    reset(key) {
      hits.delete(key);
    },
  };
}
