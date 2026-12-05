/**
 * Garde-fous éditoriaux des pages de communes : chaque page doit rester PROPRE à sa commune
 * (Google pénalise les pages locales où seul le nom change). Ces tests échouent si un texte est
 * repris d'une commune à l'autre.
 */
import { describe, expect, it } from "vitest";
import { COMMUNES, communeByCode, communeBySlug } from "./communes";

function duplicates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  return values.filter((v) => {
    const key = v.trim().toLowerCase();
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  });
}

describe("bibliothèque des communes", () => {
  it("identifiants uniques et bien formés", () => {
    expect(duplicates(COMMUNES.map((c) => c.citycode))).toEqual([]);
    expect(duplicates(COMMUNES.map((c) => c.slug))).toEqual([]);
    for (const c of COMMUNES) {
      expect(c.citycode).toMatch(/^\d{5}$/);
      expect(c.postcode).toMatch(/^\d{5}$/);
      expect(c.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(c.inName).toMatch(/^(à|au|aux) /);
      expect(c.inName.endsWith(c.name.replace(/^Le /, ""))).toBe(true);
      // Seine-et-Marne, autour de Melun et Fontainebleau.
      expect(c.lat).toBeGreaterThan(48.2);
      expect(c.lat).toBeLessThan(48.8);
      expect(c.lng).toBeGreaterThan(2.4);
      expect(c.lng).toBeLessThan(3.0);
      expect(communeBySlug(c.slug)).toBe(c);
      expect(communeByCode(c.citycode)).toBe(c);
    }
  });

  it("chaque page a assez de contenu propre", () => {
    for (const c of COMMUNES) {
      expect(c.intro.length, c.name).toBeGreaterThan(120);
      expect(c.highlights, c.name).toHaveLength(3);
      expect(c.faq.length, c.name).toBeGreaterThanOrEqual(2);
      expect(c.advice.length, c.name).toBeGreaterThan(60);
      // Description pour les moteurs de recherche : affichée en entier (environ 160 caractères).
      expect(c.metaDescription.length, c.name).toBeGreaterThan(110);
      expect(c.metaDescription.length, c.name).toBeLessThanOrEqual(165);
    }
  });

  it("aucun texte n'est repris d'une commune à l'autre", () => {
    expect(duplicates(COMMUNES.map((c) => c.intro))).toEqual([]);
    expect(duplicates(COMMUNES.map((c) => c.metaDescription))).toEqual([]);
    expect(duplicates(COMMUNES.map((c) => c.advice))).toEqual([]);
    expect(duplicates(COMMUNES.flatMap((c) => c.highlights.map((h) => h.text)))).toEqual([]);
    expect(duplicates(COMMUNES.flatMap((c) => c.faq.map((f) => f.question)))).toEqual([]);
    expect(duplicates(COMMUNES.flatMap((c) => c.faq.map((f) => f.answer)))).toEqual([]);
  });

  it("chaque texte parle de sa commune, pas d'une autre", () => {
    for (const c of COMMUNES) {
      expect(`${c.intro} ${c.metaDescription}`, c.name).toContain(c.name.replace(/^Le /, ""));
    }
  });
});
