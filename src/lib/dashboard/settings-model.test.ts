import { describe, expect, it } from "vitest";
import { META_TARGET_FIELDS } from "@/lib/meta/mapping";
import {
  META_TARGET_LABELS,
  TIME_ZONE_OPTIONS,
  geocodePrecisionLabel,
  hasMalformedPlaceholders,
  isValidModelId,
  isValidSiret,
  isValidTelegramChatId,
  isValidTimeZone,
  normalizeHhmm,
  parseDecimal,
  parseMetaFormIds,
  mapLink,
  normalizeTemplateText,
  normalizeWebUrl,
  parseCitycodes,
  parseSettingsTab,
  settingsTabHref,
  templatePreviewValues,
} from "./settings-model";

describe("onglets", () => {
  it("onglet lu dans l'URL, « Société » par défaut", () => {
    expect(parseSettingsTab("zone")).toBe("zone");
    expect(parseSettingsTab(["modeles", "zone"])).toBe("modeles");
    expect(parseSettingsTab("inconnu")).toBe("societe");
    expect(parseSettingsTab(undefined)).toBe("societe");
    expect(parseSettingsTab("__proto__")).toBe("societe");
    expect(settingsTabHref("societe")).toBe("/reglages");
    expect(settingsTabHref("ia")).toBe("/reglages?onglet=ia");
  });
});

describe("SIRET", () => {
  it("14 chiffres et clé de Luhn, espaces tolérés", () => {
    expect(isValidSiret("73282932000074")).toBe(true);
    expect(isValidSiret("732 829 320 00074")).toBe(true);
    expect(isValidSiret("73282932000075")).toBe(false);
    expect(isValidSiret("7328293200007")).toBe(false);
    expect(isValidSiret("7328293200007A")).toBe(false);
    expect(isValidSiret("")).toBe(false);
  });

  it("exception de La Poste : somme des chiffres multiple de 5 (siège : clé de Luhn)", () => {
    expect(isValidSiret("35600000000001")).toBe(true);
    expect(isValidSiret("35600000000002")).toBe(false);
    expect(isValidSiret("35600000000048")).toBe(true);
  });
});

describe("adresses web", () => {
  it("ajoute https:// et refuse ce qui n'est pas une adresse web", () => {
    expect(normalizeWebUrl("")).toBe("");
    expect(normalizeWebUrl("  exemple.fr ")).toBe("https://exemple.fr/");
    expect(normalizeWebUrl("https://g.page/r/abc/review")).toBe("https://g.page/r/abc/review");
    expect(normalizeWebUrl("http://exemple.fr/page")).toBe("http://exemple.fr/page");
    expect(normalizeWebUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeWebUrl("ftp://exemple.fr")).toBeNull();
    expect(normalizeWebUrl("pas une adresse")).toBeNull();
    expect(normalizeWebUrl("localhost")).toBeNull();
    expect(normalizeWebUrl("https://moi:secret@exemple.fr")).toBeNull();
  });
});

describe("zone", () => {
  it("codes INSEE : séparateurs variés, Corse, doublons, entrées invalides", () => {
    expect(parseCitycodes("77288, 77152;77288\n2a004  2B033")).toEqual({ codes: ["77288", "77152", "2A004", "2B033"], invalid: [] });
    expect(parseCitycodes("77000 Melun 7728")).toEqual({ codes: ["77000"], invalid: ["Melun", "7728"] });
    expect(parseCitycodes("   ")).toEqual({ codes: [], invalid: [] });
  });

  it("précision du géocodage et lien de carte", () => {
    expect(geocodePrecisionLabel("housenumber")).toBe("adresse exacte");
    expect(geocodePrecisionLabel("municipality")).toBe("centre de la commune");
    expect(geocodePrecisionLabel("autre")).toBe("autre");
    expect(mapLink(48.541332, 2.655743)).toBe("https://www.openstreetmap.org/?mlat=48.54133&mlon=2.65574#map=15/48.54133/2.65574");
  });
});

describe("modèles", () => {
  it("texte normalisé et accolades mal formées", () => {
    expect(normalizeTemplateText("  Bonjour\r\n{{prenom}}\r ")).toBe("Bonjour\n{{prenom}}");
    expect(hasMalformedPlaceholders("Bonjour {{prenom}}, {{ service }}")).toBe(false);
    expect(hasMalformedPlaceholders("Bonjour {{prenom}")).toBe(true);
    expect(hasMalformedPlaceholders("Bonjour {{pré-nom}}")).toBe(true);
    expect(hasMalformedPlaceholders("Bonjour }}")).toBe(true);
  });

  it("valeurs d'aperçu : société réglée, liens de longueur réelle", () => {
    const values = templatePreviewValues({ nom: "Nettoyage Démo", telephone: "01 99 00 00 00" }, "https://exemple.fr/");
    expect(values.nom_societe).toBe("Nettoyage Démo");
    expect(values.telephone_societe).toBe("01 99 00 00 00");
    expect(values.lien_formulaire.startsWith("https://exemple.fr/completer/")).toBe(true);
    expect(values.lien_formulaire.length).toBeGreaterThan(140);
    expect(values.lien_desinscription.startsWith("https://exemple.fr/desinscription?t=")).toBe(true);
  });
});

describe("collecte", () => {
  it("a un libellé pour chaque champ cible du formulaire Meta", () => {
    expect(Object.keys(META_TARGET_LABELS).sort()).toEqual([...META_TARGET_FIELDS].sort());
  });

  it("lit les identifiants de formulaires Meta", () => {
    expect(parseMetaFormIds("")).toEqual({ ids: [], invalid: [] });
    expect(parseMetaFormIds("1234567890123456, 1234567890123456\n987654321 ; abc 12")).toEqual({
      ids: ["1234567890123456", "987654321"],
      invalid: ["abc", "12"],
    });
  });
});

describe("horaires", () => {
  it("reconnaît les fuseaux IANA", () => {
    for (const option of TIME_ZONE_OPTIONS) expect(isValidTimeZone(option.value)).toBe(true);
    expect(isValidTimeZone("Europe/Pariss")).toBe(false);
    expect(isValidTimeZone("UTC")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(isValidTimeZone("Europe/../Paris")).toBe(false);
  });

  it("ramène une heure au format HH:MM", () => {
    expect(normalizeHhmm("8:30")).toBe("08:30");
    expect(normalizeHhmm("08:30:00")).toBe("08:30");
    expect(normalizeHhmm("20h00")).toBe("20:00");
    expect(normalizeHhmm(" 23:59 ")).toBe("23:59");
    expect(normalizeHhmm("24:00")).toBeNull();
    expect(normalizeHhmm("12:60")).toBeNull();
    expect(normalizeHhmm("midi")).toBeNull();
    expect(normalizeHhmm("")).toBeNull();
  });
});

describe("nombres saisis", () => {
  it("lit les décimaux à la française", () => {
    expect(parseDecimal("0,92")).toBe(0.92);
    expect(parseDecimal("1 000,5")).toBe(1000.5);
    expect(parseDecimal("50")).toBe(50);
    expect(parseDecimal(".5")).toBe(0.5);
    expect(parseDecimal("-3")).toBe(-3);
    expect(parseDecimal("")).toBeNull();
    expect(parseDecimal("1e3")).toBeNull();
    expect(parseDecimal("1,2,3")).toBeNull();
    expect(parseDecimal("12 €")).toBeNull();
    expect(parseDecimal("Infinity")).toBeNull();
  });
});

describe("identifiants", () => {
  it("valide un identifiant de modèle", () => {
    expect(isValidModelId("claude-haiku-5-5")).toBe(true);
    expect(isValidModelId("claude-sonnet-5-5-20261001")).toBe(true);
    expect(isValidModelId("Claude-Haiku")).toBe(false);
    expect(isValidModelId("-claude")).toBe(false);
    expect(isValidModelId("claude haiku")).toBe(false);
    expect(isValidModelId("a".repeat(101))).toBe(false);
  });

  it("valide un identifiant de discussion Telegram", () => {
    expect(isValidTelegramChatId("123456789")).toBe(true);
    expect(isValidTelegramChatId("-1001234567890")).toBe(true);
    expect(isValidTelegramChatId("@moncompte")).toBe(false);
    expect(isValidTelegramChatId("12 34")).toBe(false);
    expect(isValidTelegramChatId("")).toBe(false);
  });
});
