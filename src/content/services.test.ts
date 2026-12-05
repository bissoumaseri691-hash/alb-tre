import { describe, expect, it } from "vitest";
import { WINDOW_PLACE_SERVICE, WINDOW_SERVICES } from "@/lib/domain";
import { SERVICE_PAGES, offeredServicePages, servicePageBySlug, servicePageFor } from "./services";

describe("pages de prestations", () => {
  it("une page par prestation de vitres, adresses uniques", () => {
    expect(SERVICE_PAGES.map((p) => p.service).sort()).toEqual([...WINDOW_SERVICES].sort());
    expect(new Set(SERVICE_PAGES.map((p) => p.slug)).size).toBe(SERVICE_PAGES.length);
    for (const page of SERVICE_PAGES) {
      expect(page.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(servicePageBySlug(page.slug)).toBe(page);
      expect(servicePageFor(page.service)).toBe(page);
      // Les lieux proposés mènent bien à la prestation de la page.
      for (const place of page.places) expect(WINDOW_PLACE_SERVICE[place]).toBe(page.service);
      expect(page.metaDescription.length).toBeLessThanOrEqual(165);
      expect(page.priceFactors.length).toBeGreaterThan(0);
    }
  });

  it("aucun prix n'est écrit dans les textes", () => {
    const texts = SERVICE_PAGES.flatMap((p) => [p.intro, p.metaDescription, ...p.included, ...p.priceFactors.map((f) => f.text), ...p.faq.map((f) => f.answer)]);
    for (const text of texts) expect(text).not.toMatch(/\d\s*(€|euros?)\b/i);
  });

  it("ne publie que les prestations proposées", () => {
    expect(offeredServicePages(["vitres", "canape"]).map((p) => p.service)).toEqual(["vitres"]);
    expect(offeredServicePages([])).toEqual([]);
  });
});
