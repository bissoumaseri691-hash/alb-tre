import { describe, expect, it } from "vitest";
import { aiDisclosurePrefix, ensureAiDisclosure, stripAiDisclosure } from "./disclosure";
import { isGsm7, smsSize } from "./gsm";
import { extractTemplateVariables, findUnknownTemplateVariables, renderTemplate, TemplateRenderError } from "./render";
import { maskRecipient, sanitizeErrorMessage, sanitizeFirstName } from "./sanitize";

const ALLOWED = ["prenom", "nom_societe", "service", "lien_formulaire"] as const;

describe("retrait de la mention « Assistant automatique » (décision du 13 décembre 2026)", () => {
  it("retire la mention en tête, quel que soit le nom, et remet la majuscule", () => {
    expect(stripAiDisclosure("Assistant automatique de Albâtre : bonjour Marie, bien reçu.")).toBe("Bonjour Marie, bien reçu.");
    expect(stripAiDisclosure("  assistant AUTOMATIQUE de Ancien Nom :  petit rappel")).toBe("Petit rappel");
  });

  it("laisse intact un texte sans mention, ou qui la cite ailleurs qu'en tête", () => {
    expect(stripAiDisclosure("Bonjour Marie")).toBe("Bonjour Marie");
    expect(stripAiDisclosure("Albâtre : bonjour Marie")).toBe("Albâtre : bonjour Marie");
    const cited = "Bonjour, l'assistant automatique de Albâtre : non.";
    expect(stripAiDisclosure(cited)).toBe(cited);
  });
});

describe("mention « Assistant automatique » (AI Act art. 50)", () => {
  it("construit le préfixe avec le nom de la société", () => {
    expect(aiDisclosurePrefix("Nettoyage Melun")).toBe("Assistant automatique de Nettoyage Melun");
    expect(aiDisclosurePrefix("  Nettoyage Melun ")).toBe("Assistant automatique de Nettoyage Melun");
  });

  it("préfixe un texte qui ne commence pas par la mention", () => {
    expect(ensureAiDisclosure("Bonjour Marie", "Nettoyage Melun")).toBe(
      "Assistant automatique de Nettoyage Melun : Bonjour Marie",
    );
    expect(ensureAiDisclosure("\n  Bonjour", "X")).toBe("Assistant automatique de X : Bonjour");
  });

  it("ne double pas la mention (casse et espaces de tête ignorés)", () => {
    const text = "Assistant automatique de Nettoyage Melun : bonjour";
    expect(ensureAiDisclosure(text, "Nettoyage Melun")).toBe(text);
    expect(ensureAiDisclosure("  assistant AUTOMATIQUE de nettoyage melun - salut", "Nettoyage Melun")).toBe(
      "  assistant AUTOMATIQUE de nettoyage melun - salut",
    );
    expect(ensureAiDisclosure("Assistant  automatique de  Nettoyage Melun : x", "Nettoyage Melun")).toBe(
      "Assistant  automatique de  Nettoyage Melun : x",
    );
  });

  it("ajoute la mention si le texte cite une AUTRE société", () => {
    expect(ensureAiDisclosure("Assistant automatique de Concurrent : x", "Nettoyage Melun")).toBe(
      "Assistant automatique de Nettoyage Melun : Assistant automatique de Concurrent : x",
    );
  });

  it("est idempotente", () => {
    const once = ensureAiDisclosure("Bonjour", "Société");
    expect(ensureAiDisclosure(once, "Société")).toBe(once);
  });
});

describe("renderTemplate", () => {
  it("remplace les variables, espaces internes tolérés", () => {
    expect(renderTemplate("Bonjour {{prenom}}, {{ service }} chez {{nom_societe}}.", { prenom: "Marie", service: "canapé", nom_societe: "S" }, ALLOWED)).toBe(
      "Bonjour Marie, canapé chez S.",
    );
  });

  it("lève sur une variable utilisée mais non autorisée", () => {
    expect(() => renderTemplate("Prix : {{prix}}", { prix: "100" }, ALLOWED)).toThrow(TemplateRenderError);
    expect(() => renderTemplate("Prix : {{prix}}", { prix: "100" }, ALLOWED)).toThrow(/non autorisée.*prix/);
  });

  it("lève sur une valeur manquante", () => {
    expect(() => renderTemplate("Bonjour {{prenom}}", {}, ALLOWED)).toThrow(/Valeur manquante.*prenom/);
  });

  it("ne lit pas les propriétés héritées comme valeurs", () => {
    expect(() => renderTemplate("{{constructor}}", {}, ["constructor"])).toThrow(/Valeur manquante/);
  });

  it("lève sur des accolades mal formées", () => {
    expect(() => renderTemplate("Bonjour {{prenom", { prenom: "x" }, ALLOWED)).toThrow(/mal formé/);
    expect(() => renderTemplate("Bonjour {{pré-nom}}", {}, ALLOWED)).toThrow(/mal formé/);
  });

  it("insère les valeurs en texte brut, sans réinterprétation ni HTML", () => {
    const out = renderTemplate(
      "Bonjour {{prenom}} ({{service}})",
      { prenom: "<b>Jean</b>{{nom_societe}}", service: "ligne1\nligne2\r\tfin" },
      ALLOWED,
    );
    expect(out).toBe("Bonjour <b>Jean</b>{{nom_societe}} (ligne1 ligne2 fin)");
  });

  it("gère proprement une valeur vide (pas de « Bonjour , »)", () => {
    expect(renderTemplate("Bonjour {{prenom}},", { prenom: "" }, ALLOWED)).toBe("Bonjour,");
    expect(renderTemplate("Bonjour {{prenom}} !", { prenom: "  " }, ALLOWED)).toBe("Bonjour !");
    expect(renderTemplate("pour {{service}} chez nous", { service: "" }, ALLOWED)).toBe("pour chez nous");
    expect(renderTemplate("Bonjour {{prenom}}\nSuite", { prenom: "" }, ALLOWED)).toBe("Bonjour\nSuite");
  });

  it("liste les variables utilisées et repère les inconnues", () => {
    expect(extractTemplateVariables("{{a}} {{b}} {{a}}")).toEqual(["a", "b"]);
    expect(findUnknownTemplateVariables("{{prenom}} {{montant}}", ALLOWED)).toEqual(["montant"]);
  });
});

describe("masquage et nettoyage des journaux", () => {
  it("masque les destinataires", () => {
    expect(maskRecipient("email", "marie.durand@exemple.fr")).toBe("m***@exemple.fr");
    expect(maskRecipient("sms", "+33612345678")).not.toContain("12345");
  });

  it("retire emails, téléphones et motifs de clés des messages d'erreur", () => {
    const out = sanitizeErrorMessage(
      new Error("Invalid to: marie.durand@exemple.fr / +33 6 12 34 56 78 key xkeysib-abcdef123456 bot123456:ABC_def-ghi"),
    );
    expect(out).not.toContain("marie.durand@");
    expect(out).not.toContain("12 34 56");
    expect(out).not.toContain("xkeysib-abcdef");
    expect(out).not.toContain("ABC_def");
    expect(out).toContain("m***@exemple.fr");
  });

  it("tronque les messages trop longs", () => {
    expect(sanitizeErrorMessage("x".repeat(1000)).length).toBeLessThanOrEqual(300);
  });

  it("n'accepte qu'un prénom plausible", () => {
    expect(sanitizeFirstName("Marie Durand")).toBe("Marie");
    expect(sanitizeFirstName("Jean-Pierre")).toBe("Jean-Pierre");
    expect(sanitizeFirstName("Zoë")).toBe("Zoë");
    expect(sanitizeFirstName("O'Neil")).toBe("O'Neil");
    expect(sanitizeFirstName("0612345678")).toBeNull();
    expect(sanitizeFirstName("marie@exemple.fr")).toBeNull();
    expect(sanitizeFirstName("Marie06")).toBeNull();
    expect(sanitizeFirstName("")).toBeNull();
    expect(sanitizeFirstName(null)).toBeNull();
  });
});

describe("alphabet GSM-7", () => {
  it("détecte les caractères qui imposent l'Unicode", () => {
    expect(isGsm7("Bonjour, à bientôt")).toBe(false); // « ô » hors GSM-7
    expect(isGsm7("Bonjour, été à Melun : 10€ {ok}")).toBe(true);
    expect(isGsm7("Ça va")).toBe(true);
    expect(isGsm7("ça va")).toBe(false);
    expect(isGsm7("😀")).toBe(false);
  });

  it("taille d'un SMS : encodage, unités, nombre de SMS facturés", () => {
    expect(smsSize("")).toEqual({ encoding: "gsm7", units: 0, segments: 0 });
    expect(smsSize("a".repeat(160))).toEqual({ encoding: "gsm7", units: 160, segments: 1 });
    expect(smsSize("a".repeat(161))).toEqual({ encoding: "gsm7", units: 161, segments: 2 });
    expect(smsSize("a".repeat(306))).toEqual({ encoding: "gsm7", units: 306, segments: 2 });
    expect(smsSize("a".repeat(307)).segments).toBe(3);
    // « € » appartient à l'extension : il compte double.
    expect(smsSize("10€")).toEqual({ encoding: "gsm7", units: 4, segments: 1 });
    expect(smsSize("ô".repeat(70))).toEqual({ encoding: "unicode", units: 70, segments: 1 });
    expect(smsSize("ô".repeat(71))).toEqual({ encoding: "unicode", units: 71, segments: 2 });
    expect(smsSize("ô".repeat(135)).segments).toBe(3);
  });
});
