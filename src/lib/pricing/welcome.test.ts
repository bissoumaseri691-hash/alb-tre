/**
 * Offre de bienvenue : à qui et quand elle s'applique (réglage, dates de la demande, lieu,
 * nouveau client), et date civile d'arrivée d'une demande dans le fuseau des réglages.
 */
import { describe, expect, it } from "vitest";
import { civilDateIn, welcomeOfferFor, welcomeOfferRefusal, type WelcomeOfferSettings } from "./welcome";

const OFFER: WelcomeOfferSettings = {
  active: true,
  remiseBp: 2000,
  du: "2026-12-08",
  au: "2026-12-31",
  lieux: ["maison"],
  libelle: "Offre de bienvenue, 1re intervention",
};
const NEW_HOUSE = { place: "maison" as const, requestDate: "2026-12-15", returningClient: false };

describe("offre de bienvenue : éligibilité", () => {
  it("nouveau client, maison, demande dans les dates : taux et libellé du réglage", () => {
    expect(welcomeOfferFor(OFFER, NEW_HOUSE)).toEqual({ remiseBp: 2000, libelle: "Offre de bienvenue, 1re intervention" });
  });

  it("bornes incluses ; avant ou après : refusée", () => {
    expect(welcomeOfferRefusal(OFFER, { ...NEW_HOUSE, requestDate: "2026-12-08" })).toBeNull();
    expect(welcomeOfferRefusal(OFFER, { ...NEW_HOUSE, requestDate: "2026-12-31" })).toBeNull();
    expect(welcomeOfferRefusal(OFFER, { ...NEW_HOUSE, requestDate: "2026-12-07" })).toBe("avant");
    expect(welcomeOfferRefusal(OFFER, { ...NEW_HOUSE, requestDate: "2027-01-01" })).toBe("apres");
  });

  it("sans dates : toujours valable", () => {
    expect(welcomeOfferRefusal({ ...OFFER, du: null, au: null }, { ...NEW_HOUSE, requestDate: "2030-06-01" })).toBeNull();
  });

  it("désactivée, client qui a déjà signé, ou lieu non concerné : aucune offre", () => {
    expect(welcomeOfferRefusal({ ...OFFER, active: false }, NEW_HOUSE)).toBe("inactive");
    expect(welcomeOfferRefusal(OFFER, { ...NEW_HOUSE, returningClient: true })).toBe("client_connu");
    expect(welcomeOfferRefusal(OFFER, { ...NEW_HOUSE, place: "appartement" })).toBe("lieu");
    expect(welcomeOfferRefusal(OFFER, { ...NEW_HOUSE, place: "commerce" })).toBe("lieu");
    expect(welcomeOfferFor(OFFER, { ...NEW_HOUSE, returningClient: true })).toBeNull();
    expect(welcomeOfferRefusal({ ...OFFER, lieux: ["maison", "appartement"] }, { ...NEW_HOUSE, place: "appartement" })).toBeNull();
  });
});

describe("date civile d'arrivée", () => {
  it("dans le fuseau des réglages : 31 décembre 23 h 30 UTC = 1er janvier à Paris", () => {
    expect(civilDateIn(new Date("2026-12-31T23:30:00Z"), "Europe/Paris")).toBe("2027-01-01");
    expect(civilDateIn(new Date("2026-12-31T22:30:00Z"), "Europe/Paris")).toBe("2026-12-31");
  });
});
