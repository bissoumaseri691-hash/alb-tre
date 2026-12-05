import { describe, expect, it } from "vitest";
import { SERVICES } from "./index";
import {
  WINDOW_EXTRAS_BY_PLACE,
  WINDOW_ITEMS_BY_PLACE,
  WINDOW_PLACES,
  WINDOW_PLACE_SERVICE,
  WINDOW_SERVICES,
  describeWindowDetails,
  offeredWindowPlaces,
  windowPaneCount,
  windowPlacesForService,
  type WindowDetails,
} from "./windows";
import { readWindowDetails } from "./window-details";

const HOUSE: WindowDetails = {
  lieu: "maison",
  quantites: { fenetres: 5, baies: 2, fenetresToit: 0 },
  cotes: "exterieur",
  dernierNettoyage: "moins_6_mois",
  options: ["petitsCarreaux"],
};

describe("vocabulaire des vitres", () => {
  it("chaque lieu correspond à une prestation de vitres du catalogue qui exige le nombre de vitres", () => {
    for (const place of WINDOW_PLACES) {
      const service = WINDOW_PLACE_SERVICE[place];
      expect(WINDOW_SERVICES).toContain(service);
      expect(SERVICES[service].required).toContain("quantite");
      expect(WINDOW_ITEMS_BY_PLACE[place].length).toBeGreaterThan(0);
      expect(WINDOW_EXTRAS_BY_PLACE[place].length).toBeGreaterThan(0);
    }
  });

  it("compte les vitres sans les entrées de copropriété", () => {
    expect(windowPaneCount(HOUSE)).toBe(7);
    expect(windowPaneCount({ quantites: { entrees: 4, portesVitrees: 3 } })).toBe(3);
    expect(windowPaneCount({ quantites: {} })).toBe(0);
  });

  it("décrit le détail en clair, sans les quantités nulles", () => {
    expect(describeWindowDetails(HOUSE)).toEqual([
      { label: "Lieu", value: "Maison" },
      { label: "Fenêtres", value: "5" },
      { label: "Baies vitrées", value: "2" },
      { label: "Côtés", value: "Extérieur seulement" },
      { label: "Dernier nettoyage", value: "Il y a moins de 6 mois" },
      { label: "À prévoir aussi", value: "des fenêtres à petits carreaux" },
    ]);
  });

  it("relit le détail d'une demande et ignore une valeur invalide", () => {
    expect(readWindowDetails({ vitres: HOUSE })).toEqual(HOUSE);
    expect(readWindowDetails({})).toBeNull();
    expect(readWindowDetails(null)).toBeNull();
    expect(readWindowDetails({ vitres: { ...HOUSE, lieu: "chateau" } })).toBeNull();
    expect(readWindowDetails({ vitres: { ...HOUSE, quantites: { fenetres: -1 } } })).toBeNull();
  });

  it("ne propose que les lieux des prestations proposées", () => {
    expect(offeredWindowPlaces(["vitres", "canape"])).toEqual(["maison", "appartement"]);
    expect(offeredWindowPlaces(["vitres_copropriete"])).toEqual(["copropriete"]);
    expect(offeredWindowPlaces(["canape"])).toEqual([]);
    expect(windowPlacesForService("vitres_professionnels")).toEqual(["commerce"]);
    expect(windowPlacesForService("vitres")).toEqual(["maison", "appartement"]);
  });
});
