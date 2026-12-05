import { describe, expect, it } from "vitest";
import { SERVICE_KEYS } from "@/lib/domain";
import { serviceOptionsFor } from "@/lib/forms/shared";
import { SERVICE_GROUPS, faqFor, siteTheme, visibleGroups } from "./site";

const VITRES = ["vitres", "vitres_professionnels", "vitres_copropriete"];

describe("contenu du site selon les prestations proposées", () => {
  it("chaque prestation du catalogue a sa place dans exactement un groupe du site", () => {
    const keys = SERVICE_GROUPS.flatMap((g) => g.services.map((s) => s.key));
    expect([...keys].sort()).toEqual([...SERVICE_KEYS].sort());
  });

  it("vitres seulement : trois groupes « vitres », thème vitres, FAQ des vitres", () => {
    expect(visibleGroups(VITRES).map((g) => g.id)).toEqual(["vitres-particuliers", "vitres-professionnels", "vitres-copropriete"]);
    expect(siteTheme(VITRES)).toBe("vitres");
    expect(faqFor("vitres").some((f) => f.question.includes("intérieur et l'extérieur"))).toBe(true);
  });

  it("tout le catalogue : thème nettoyage ; un groupe n'affiche que ses prestations proposées", () => {
    expect(siteTheme(SERVICE_KEYS)).toBe("nettoyage");
    expect(visibleGroups(["canape", "vitres"]).find((g) => g.id === "textiles")?.services.map((s) => s.key)).toEqual(["canape"]);
    expect(faqFor("nettoyage").some((f) => f.theme === "vitres")).toBe(false);
  });

  it("formulaires : seulement les prestations proposées, puis « Autre »", () => {
    expect(serviceOptionsFor(VITRES).map((o) => o.value)).toEqual([...VITRES, "autre"]);
  });
});
