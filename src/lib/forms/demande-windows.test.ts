/**
 * Formulaire vitres du site : validation des champs propres aux vitres, conversion en demande
 * (détail dans `options.vitres`, quantité = nombre de vitres, salissure déduite, champs masqués
 * ignorés) et enregistrement de bout en bout dans la base.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { leads } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { parseLeadOrigin, readLeadOrigin } from "@/lib/crm/origin";
import { readWindowDetails } from "@/lib/domain/window-details";
import { resetEnvCache, testEnvValues } from "@/lib/messaging/test-fixtures";
import { SETTINGS_DEFAULTS, setSetting } from "@/lib/settings";
import {
  consentFingerprint,
  createDemandeFormToken,
  mapDemandeToIncoming,
  parseDemande,
  submitDemande,
  withWindowService,
  type DemandeDeps,
} from "./demande";
import { FIELD_MESSAGES } from "./fields";
import type { DemandeValues } from "./shared";

const NOW = new Date("2026-12-05T10:00:00Z");
const CONSENT = "J'accepte d'être recontacté par Vitres Test par téléphone, SMS ou email au sujet de ma demande";

let t: TestDb;
let n = 0;

beforeAll(async () => {
  for (const [k, v] of Object.entries(testEnvValues())) vi.stubEnv(k, v);
  resetEnvCache();
  t = await createTestDb();
  await setSetting(t.db, "societe", { ...SETTINGS_DEFAULTS.societe, nom: "Vitres Test" }, null);
});

afterAll(async () => {
  await t.close();
  vi.unstubAllEnvs();
  resetEnvCache();
});

/** Envoi typique du formulaire vitres (étapes 1 à 3), tel que le navigateur l'envoie. */
function windowValues(overrides: DemandeValues = {}): DemandeValues {
  n += 1;
  return withWindowService({
    windowPlace: "maison",
    countWindows: "6",
    countFrenchWindows: "2",
    countBayWindows: "1",
    countRoofWindows: "0",
    extraVeranda: "oui",
    windowSides: "les_deux",
    windowHeight: "un_etage",
    windowLastCleaned: "plus_1_an",
    windowFrequency: "semestriel",
    timing: "dans_le_mois",
    clientType: "particulier",
    firstName: "Camille",
    lastName: "Martin",
    email: `vitres${n}@exemple.fr`,
    postcode: "77300",
    city: "Fontainebleau",
    consent: "oui",
    ...overrides,
  });
}

function parsed(values: DemandeValues) {
  const result = parseDemande(values, NOW);
  if (!result.ok) throw new Error(`Envoi refusé : ${JSON.stringify(result.fieldErrors)}`);
  return result.data;
}

function incoming(values: DemandeValues) {
  return mapDemandeToIncoming(parsed(values), {
    submissionId: crypto.randomUUID(),
    receivedAt: NOW,
    consentText: CONSENT,
    values,
    photos: [],
  });
}

describe("validation", () => {
  it("déduit la prestation du lieu choisi", () => {
    expect(withWindowService({ windowPlace: "maison" }).service).toBe("vitres");
    expect(withWindowService({ windowPlace: "appartement" }).service).toBe("vitres");
    expect(withWindowService({ windowPlace: "commerce", service: "canape" }).service).toBe("vitres_professionnels");
    expect(withWindowService({ windowPlace: "copropriete" }).service).toBe("vitres_copropriete");
    // Lieu inconnu : rien n'est changé (la prestation reste celle envoyée).
    expect(withWindowService({ windowPlace: "chateau", service: "vitres" }).service).toBe("vitres");
  });

  it("refuse un nombre de vitres invalide, un choix inconnu et une date manquante", () => {
    const result = parseDemande(
      windowValues({ countWindows: "beaucoup", countBayWindows: "501", windowSides: "dessus", timing: "date", desiredDate: "" }),
      NOW,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.fieldErrors).toMatchObject({
      countWindows: FIELD_MESSAGES.countInvalid,
      countBayWindows: FIELD_MESSAGES.countInvalid,
      windowSides: FIELD_MESSAGES.choiceInvalid,
      desiredDate: FIELD_MESSAGES.timingDateMissing,
    });
  });

  it("accepte un envoi sans aucune précision facultative", () => {
    const result = parseDemande(
      withWindowService({
        windowPlace: "appartement",
        countWindows: "3",
        clientType: "particulier",
        firstName: "Lou",
        lastName: "Bernard",
        phone: "06 12 34 56 78",
        postcode: "77000",
        consent: "oui",
      }),
      NOW,
    );
    expect(result.ok).toBe(true);
  });
});

describe("conversion en demande", () => {
  it("enregistre le détail, la quantité totale et la salissure déduite", () => {
    const lead = incoming(windowValues());
    expect(lead.known).toMatchObject({ service: "vitres", quantity: 9, soilingLevel: "tres_sale", desiredDateText: "Dans le mois" });
    expect(lead.options).toEqual({
      vitres: {
        lieu: "maison",
        quantites: { fenetres: 6, portesFenetres: 2, baies: 1, fenetresToit: 0 },
        cotes: "les_deux",
        hauteur: "un_etage",
        dernierNettoyage: "plus_1_an",
        frequence: "semestriel",
        options: ["veranda"],
      },
    });
    expect(readWindowDetails(lead.options)).not.toBeNull();
  });

  it("donne les réponses en clair, sans les noms techniques des champs", () => {
    const lead = incoming(windowValues());
    expect(lead.answers).toMatchObject({
      "Vitres – Lieu": "Maison",
      "Vitres – Fenêtres": "6",
      "Vitres – Baies vitrées": "1",
      "Vitres – Côtés": "Intérieur et extérieur",
      "Vitres – À prévoir aussi": "une véranda",
      "Délai souhaité": "Dans le mois",
    });
    expect(Object.keys(lead.answers).some((k) => k.startsWith("count") || k.startsWith("window") || k === "timing")).toBe(false);
  });

  it("ignore les champs restés remplis mais masqués par un choix ultérieur", () => {
    const lead = incoming(
      windowValues({
        // Compteurs d'un autre lieu, étage d'appartement et date précise abandonnés.
        countShopWindows: "4",
        countEntrances: "2",
        floor: "3",
        hasElevator: "non",
        desiredDate: "2026-12-20",
        timing: "des_que_possible",
        extraFrames: "oui",
      }),
    );
    expect(lead.known.floor).toBeUndefined();
    expect(lead.known.hasElevator).toBeUndefined();
    expect(lead.known.desiredDate).toBeUndefined();
    expect(lead.known.desiredDateText).toBe("Dès que possible");
    expect(lead.answers.floor).toBeUndefined();
    expect(lead.answers.desiredDate).toBeUndefined();
    const details = readWindowDetails(lead.options);
    expect(details?.quantites.vitrines).toBeUndefined();
    expect(details?.quantites.entrees).toBeUndefined();
    // Les cadres et rebords sont proposés pour une maison : l'option est gardée.
    expect(details?.options).toEqual(["veranda", "encadrements"]);
  });

  it("véranda : la précision sur le toit est gardée si la véranda est cochée, sinon ignorée", () => {
    const lead = incoming(windowValues({ windowVeranda: "toit" }));
    expect(readWindowDetails(lead.options)?.veranda).toBe("toit");
    expect(lead.answers["Vitres – Véranda"]).toBe("Avec le toit, jusqu'à 20 m²");
    expect(readWindowDetails(incoming(windowValues({ extraVeranda: "", windowVeranda: "toit" })).options)?.veranda).toBeUndefined();
    expect(readWindowDetails(incoming(windowValues({ windowPlace: "appartement", windowVeranda: "toit" })).options)?.veranda).toBeUndefined();
  });

  it("appartement : garde l'étage et l'ascenseur, pas la hauteur", () => {
    const lead = incoming(windowValues({ windowPlace: "appartement", floor: "4", hasElevator: "oui", windowHeight: "plusieurs_etages", extraVeranda: "oui" }));
    expect(lead.known).toMatchObject({ floor: 4, hasElevator: true });
    const details = readWindowDetails(lead.options);
    expect(details?.hauteur).toBeUndefined();
    // Pas de véranda proposée pour un appartement.
    expect(details?.options).toEqual([]);
  });

  it("copropriété : les entrées ne comptent pas dans le nombre de vitres", () => {
    const lead = incoming(
      windowValues({ windowPlace: "copropriete", clientType: "pro", companyName: "Syndic Exemple", countEntrances: "3", countGlassDoors: "6", countWindows: "12" }),
    );
    expect(lead.known).toMatchObject({ service: "vitres_copropriete", quantity: 18 });
    expect(lead.contact.companyName).toBe("Syndic Exemple");
  });

  it("une date précise est gardée telle quelle", () => {
    const lead = incoming(windowValues({ timing: "date", desiredDate: "2026-12-20" }));
    expect(lead.known.desiredDate).toBe("2026-12-20");
    expect(lead.known.desiredDateText).toBeUndefined();
  });

  it("le formulaire complet (sans lieu) ne produit aucun détail de vitres", () => {
    const values: DemandeValues = {
      clientType: "particulier",
      firstName: "Camille",
      lastName: "Martin",
      email: "complet@exemple.fr",
      postcode: "77000",
      service: "vitres",
      quantity: "8",
      consent: "oui",
    };
    const lead = incoming(values);
    expect(lead.options).toBeUndefined();
    expect(lead.known.quantity).toBe(8);
  });
});

describe("envoi de bout en bout", () => {
  it("écrit la demande avec le détail des vitres et la quantité", async () => {
    const deps: DemandeDeps = {
      db: t.db,
      now: () => NOW,
      emitLeadReceived: async () => {},
      uploadPhotos: async (files, prefix) => files.map((_, i) => `${prefix}/photo-${i}.jpg`),
      reportError: () => {},
      newFormToken: (consentText) => `nouveau:${consentFingerprint(consentText)}`,
      throttle: () => true,
    };
    // Le navigateur envoie aussi la prestation calculée ; le serveur la redéduit du lieu.
    const values: DemandeValues = { ...windowValues(), service: "" };
    const result = await submitDemande(deps, {
      values,
      formToken: createDemandeFormToken(new Date(NOW.getTime() - 60_000), CONSENT),
      honeypot: "",
      photos: [new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "baie.jpg", { type: "image/jpeg" })],
      origin: parseLeadOrigin({ page: "/lavage-de-vitres/avon", landing: "/?utm_source=flyer", referrer: "google.fr" }),
    });
    expect(result).toMatchObject({ ok: true, created: true });
    if (!result.ok || !result.leadId) return;
    const [row] = await t.db.select().from(leads).where(eq(leads.id, result.leadId));
    expect(row.service).toBe("vitres");
    expect(row.segment).toBe("particulier");
    expect(row.quantity).toBe(9);
    expect(row.soilingLevel).toBe("tres_sale");
    expect(row.desiredDateText).toBe("Dans le mois");
    expect(row.photos).toHaveLength(1);
    expect(readWindowDetails(row.options)?.lieu).toBe("maison");
    expect(readLeadOrigin(row.rawPayload)).toMatchObject({ page: "/lavage-de-vitres/avon", landing: "/", utm: { source: "flyer" }, referrer: "google.fr" });
  });
});
