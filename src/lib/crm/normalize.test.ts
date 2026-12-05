import { describe, expect, it } from "vitest";
import { firstNameOnly, isMobilePhone, maskEmail, maskPhone, normalizeEmail, normalizePhone } from "./normalize";

describe("normalisation des coordonnées", () => {
  it("normalise les emails", () => {
    expect(normalizeEmail("  Jean.Dupont@Exemple.FR ")).toBe("jean.dupont@exemple.fr");
    expect(normalizeEmail("pas-un-email")).toBeNull();
    expect(normalizeEmail(null)).toBeNull();
  });

  it("normalise les téléphones français en E.164", () => {
    expect(normalizePhone("06 12 34 56 78")).toBe("+33612345678");
    expect(normalizePhone("+33 6 12 34 56 78")).toBe("+33612345678");
    expect(normalizePhone("0033612345678")).toBe("+33612345678");
    expect(normalizePhone("01 64 00 00 00")).toBe("+33164000000");
    expect(normalizePhone("123")).toBeNull();
  });

  it("deux saisies différentes du même numéro donnent la même valeur", () => {
    expect(normalizePhone("06.12.34.56.78")).toBe(normalizePhone("+33612345678"));
  });

  it("détecte les mobiles", () => {
    expect(isMobilePhone("+33612345678")).toBe(true);
    expect(isMobilePhone("+33164000000")).toBe(false);
  });

  it("masque les coordonnées", () => {
    expect(maskEmail("jean@exemple.fr")).toBe("j***@exemple.fr");
    expect(maskPhone("+33612345678")).toBe("+336******78");
  });

  it("n'extrait que le prénom", () => {
    expect(firstNameOnly(null, "Marie Curie")).toBe("Marie");
    expect(firstNameOnly("Paul", "Paul Martin")).toBe("Paul");
    expect(firstNameOnly(null, null)).toBeNull();
  });
});
