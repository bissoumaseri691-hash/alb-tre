import { describe, expect, it } from "vitest";
import { createRateLimiter } from "./rate-limit";

describe("createRateLimiter", () => {
  it("bloque au-delà de la limite puis libère après la fenêtre glissante", () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 3, windowMs: 1000, now: () => now });
    expect([1, 2, 3].map(() => limiter.consume(["ip:a"]))).toEqual([true, true, true]);
    expect(limiter.consume(["ip:a"])).toBe(false);
    expect(limiter.consume(["ip:b"])).toBe(true);
    now = 999;
    expect(limiter.consume(["ip:a"])).toBe(false);
    now = 1000;
    expect(limiter.consume(["ip:a"])).toBe(true);
  });

  it("plusieurs clés : bloqué si l'une d'elles est saturée, sans compter la tentative", () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => 0 });
    expect(limiter.consume(["ip:x", "compte:1"])).toBe(true);
    expect(limiter.consume(["ip:y", "compte:1"])).toBe(true);
    expect(limiter.consume(["ip:z", "compte:1"])).toBe(false);
    // ip:z n'a pas été comptée : une autre clé de compte passe encore deux fois.
    expect(limiter.consume(["ip:z", "compte:2"])).toBe(true);
    expect(limiter.consume(["ip:z", "compte:3"])).toBe(true);
    expect(limiter.consume(["ip:z", "compte:4"])).toBe(false);
  });

  it("reset efface une clé et la mémoire reste bornée", () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => 0, maxKeys: 2 });
    expect(limiter.consume(["a"])).toBe(true);
    expect(limiter.consume(["a"])).toBe(false);
    limiter.reset("a");
    expect(limiter.consume(["a"])).toBe(true);
    limiter.consume(["b"]);
    limiter.consume(["c"]); // « a » (la plus ancienne) est oubliée
    expect(limiter.consume(["a"])).toBe(true);
  });
});
