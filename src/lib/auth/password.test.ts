import { describe, expect, it } from "vitest";
import { generateTemporaryPassword } from "./password";

describe("generateTemporaryPassword", () => {
  it("24 caractères par défaut avec minuscule, majuscule, chiffre et symbole", () => {
    for (let i = 0; i < 200; i++) {
      const pwd = generateTemporaryPassword();
      expect(pwd).toHaveLength(24);
      expect(pwd).toMatch(/[a-z]/);
      expect(pwd).toMatch(/[A-Z]/);
      expect(pwd).toMatch(/[2-9]/);
      expect(pwd).toMatch(/[-_.!@#%+=?]/);
      expect(pwd).not.toMatch(/[\s"'`\\$]/);
    }
  });

  it("ne se répète pas", () => {
    const set = new Set(Array.from({ length: 500 }, () => generateTemporaryPassword()));
    expect(set.size).toBe(500);
  });

  it("respecte la longueur demandée et refuse les longueurs dangereuses", () => {
    expect(generateTemporaryPassword(12)).toHaveLength(12);
    expect(generateTemporaryPassword(72)).toHaveLength(72);
    expect(() => generateTemporaryPassword(8)).toThrow();
    expect(() => generateTemporaryPassword(100)).toThrow();
    expect(() => generateTemporaryPassword(12.5)).toThrow();
  });

  it("mélange les classes imposées (pas toujours en tête)", () => {
    // Aléa constant (0) : sans mélange on obtiendrait « aA2- » suivi de « a ».
    const pwd = generateTemporaryPassword(16, () => 0);
    expect(pwd).toHaveLength(16);
    expect(pwd).not.toBe(`aA2-${"a".repeat(12)}`);
    expect(pwd).toBe(`A2-${"a".repeat(13)}`);
  });
});
