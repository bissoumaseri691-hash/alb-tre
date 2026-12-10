import { describe, expect, it } from "vitest";
import { longFrenchDate, siteTaxCredit, siteWelcomeOffer, upcomingStart } from "./offers";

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

describe("date des premières interventions", () => {
  it("annoncée tant qu'elle est à venir, en toutes lettres", () => {
    expect(upcomingStart("2027-01-01", "2026-12-10")).toEqual({ date: "2027-01-01", label: "1er janvier 2027" });
    expect(longFrenchDate("2027-03-15")).toBe("15 mars 2027");
  });

  it("le jour même, après, ou sans date : rien n'est annoncé", () => {
    expect(upcomingStart("2027-01-01", "2027-01-01")).toBeNull();
    expect(upcomingStart("2027-01-01", "2027-02-03")).toBeNull();
    expect(upcomingStart(null, "2026-12-10")).toBeNull();
  });
});

describe("crédit d'impôt annoncé sur le site", () => {
  const devis = { sapActif: true, sapNumeroDeclaration: " SAP123456789 ", sapCooperative: " Coop Exemple ", sapAvanceImmediate: true };

  it("activé avec son numéro : déclaration, coopérative et avance immédiate", () => {
    expect(siteTaxCredit(devis)).toEqual({ declaration: "SAP123456789", cooperative: "Coop Exemple", advance: true });
    expect(siteTaxCredit({ ...devis, sapCooperative: "", sapAvanceImmediate: false })).toEqual({ declaration: "SAP123456789", cooperative: null, advance: false });
  });

  it("coupé ou sans numéro : rien n'est annoncé", () => {
    expect(siteTaxCredit({ ...devis, sapActif: false })).toBeNull();
    expect(siteTaxCredit({ ...devis, sapNumeroDeclaration: " " })).toBeNull();
  });
});
