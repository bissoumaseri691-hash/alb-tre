import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS } from "@/lib/auth/roles";
import { activeHref, navigationFor, pendingBadgeText, splitBottomBar } from "./navigation";

describe("navigation du tableau de bord", () => {
  it("le propriétaire voit tout ; l'employé seulement le pipeline, l'agenda, les contacts et les interventions", () => {
    expect(navigationFor(ROLE_PERMISSIONS.proprietaire).map((i) => i.href)).toEqual([
      "/a-valider",
      "/pipeline",
      "/agenda",
      "/contacts",
      "/interventions",
      "/veille",
      "/publicite",
      "/indicateurs",
      "/agents",
      "/reglages",
    ]);
    expect(navigationFor(ROLE_PERMISSIONS.employe).map((i) => i.href)).toEqual(["/pipeline", "/agenda", "/contacts", "/interventions"]);
  });

  it("entrée active : sous-pages et fiche lead rattachée au pipeline", () => {
    const items = navigationFor(ROLE_PERMISSIONS.proprietaire);
    expect(activeHref("/pipeline", items)).toBe("/pipeline");
    expect(activeHref("/leads/123", items)).toBe("/pipeline");
    expect(activeHref("/reglages/zone", items)).toBe("/reglages");
    expect(activeHref("/a-validerx", items)).toBeNull();
  });

  it("barre du bas : 5 cases au plus, le reste dans « Plus »", () => {
    const owner = splitBottomBar(navigationFor(ROLE_PERMISSIONS.proprietaire));
    expect(owner.visible.map((i) => i.href)).toEqual(["/a-valider", "/pipeline", "/agenda", "/contacts"]);
    expect(owner.more.map((i) => i.href)).toEqual(["/interventions", "/veille", "/publicite", "/indicateurs", "/agents", "/reglages"]);
    expect(splitBottomBar(navigationFor(ROLE_PERMISSIONS.employe)).more).toEqual([]);
  });

  it("pastille des validations en attente", () => {
    expect(pendingBadgeText(0)).toBeNull();
    expect(pendingBadgeText(3)).toBe("3");
    expect(pendingBadgeText(150)).toBe("99+");
    expect(pendingBadgeText(Number.NaN)).toBeNull();
  });
});
