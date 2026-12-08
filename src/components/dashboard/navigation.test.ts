import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS } from "@/lib/auth/roles";
import { activeHref, homePathFor, navigationFor, pendingBadgeText, splitBottomBar } from "./navigation";

describe("navigation du tableau de bord", () => {
  it("le propriétaire voit tout sauf « Ma journée » ; l'employé seulement sa journée, le pipeline, l'agenda, les contacts et les interventions", () => {
    expect(navigationFor(ROLE_PERMISSIONS.proprietaire).map((i) => i.href)).toEqual([
      "/a-valider",
      "/pipeline",
      "/agenda",
      "/contacts",
      "/interventions",
      "/veille",
      "/publicite",
      "/indicateurs",
      "/gains",
      "/agents",
      "/reglages",
    ]);
    expect(navigationFor(ROLE_PERMISSIONS.employe).map((i) => i.href)).toEqual(["/ma-journee", "/pipeline", "/agenda", "/gains", "/contacts", "/interventions"]);
    // Sur téléphone : sa journée, le pipeline et l'agenda restent dans la barre du bas.
    expect(splitBottomBar(navigationFor(ROLE_PERMISSIONS.employe)).visible.map((i) => i.href)).toEqual(["/ma-journee", "/pipeline", "/agenda", "/gains"]);
    // Même adresse, deux libellés : « Mes gains » pour une assistante, « Rémunérations » pour le propriétaire.
    expect(navigationFor(ROLE_PERMISSIONS.employe).find((i) => i.href === "/gains")?.label).toBe("Mes gains");
    expect(navigationFor(ROLE_PERMISSIONS.proprietaire).filter((i) => i.href === "/gains").map((i) => i.label)).toEqual(["Rémunérations"]);
  });

  it("accueil : le pipeline pour qui voit tout, « Ma journée » sinon", () => {
    expect(homePathFor(ROLE_PERMISSIONS.proprietaire)).toBe("/pipeline");
    expect(homePathFor(ROLE_PERMISSIONS.employe)).toBe("/ma-journee");
    expect(homePathFor([])).toBe("/ma-journee");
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
    expect(owner.more.map((i) => i.href)).toEqual(["/interventions", "/veille", "/publicite", "/indicateurs", "/gains", "/agents", "/reglages"]);
    expect(splitBottomBar(navigationFor(ROLE_PERMISSIONS.employe)).more.map((i) => i.href)).toEqual(["/contacts", "/interventions"]);
  });

  it("pastille des validations en attente", () => {
    expect(pendingBadgeText(0)).toBeNull();
    expect(pendingBadgeText(3)).toBe("3");
    expect(pendingBadgeText(150)).toBe("99+");
    expect(pendingBadgeText(Number.NaN)).toBeNull();
  });
});
