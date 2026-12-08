import { describe, expect, it } from "vitest";
import { siteWelcomeOffer } from "./offers";

const offer = { active: true, remiseBp: 2000, du: "2026-12-07", au: null, lieux: ["maison"] as const, libelle: "Offre de bienvenue, 1re intervention" };

describe("offre de bienvenue annoncée sur le site", () => {
  it("active et dans ses dates : libellé, taux et lieux des réglages", () => {
    expect(siteWelcomeOffer(offer, "2026-12-08")).toEqual({
      label: "Offre de bienvenue, 1re intervention",
      title: "Offre de bienvenue",
      detail: "1re intervention",
      discountLabel: "−20 %",
      places: ["maison"],
    });
    expect(siteWelcomeOffer({ ...offer, lieux: ["maison", "appartement"], libelle: " " }, "2026-12-07")).toMatchObject({ label: "Offre de bienvenue", title: "Offre de bienvenue", detail: null, places: ["maison", "appartement"] });
  });

  it("inactive, sans taux, sans lieu ou hors dates : rien n'est annoncé", () => {
    expect(siteWelcomeOffer({ ...offer, active: false }, "2026-12-08")).toBeNull();
    expect(siteWelcomeOffer({ ...offer, remiseBp: 0 }, "2026-12-08")).toBeNull();
    expect(siteWelcomeOffer({ ...offer, lieux: [] }, "2026-12-08")).toBeNull();
    expect(siteWelcomeOffer(offer, "2026-12-06")).toBeNull();
    expect(siteWelcomeOffer({ ...offer, au: "2026-12-31" }, "2027-01-01")).toBeNull();
    expect(siteWelcomeOffer({ ...offer, au: "2026-12-31" }, "2026-12-31")).not.toBeNull();
  });
});
