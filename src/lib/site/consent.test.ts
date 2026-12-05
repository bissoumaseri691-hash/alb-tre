import { describe, expect, it } from "vitest";
import { CONSENT_COOKIE, consentCookie, expireCookieLines, readConsent, validPixelId } from "./consent";

describe("consentement aux traceurs publicitaires", () => {
  it("lecture et écriture du choix (6 mois)", () => {
    expect(readConsent("")).toBeNull();
    expect(readConsent(`a=1; ${CONSENT_COOKIE}=oui; b=2`)).toBe("oui");
    expect(readConsent(`${CONSENT_COOKIE}=non`)).toBe("non");
    expect(readConsent(`${CONSENT_COOKIE}=peut-etre`)).toBeNull();
    expect(consentCookie("oui", true)).toBe(`${CONSENT_COOKIE}=oui; Path=/; Max-Age=15724800; SameSite=Lax; Secure`);
    expect(consentCookie("non", false)).not.toContain("Secure");
  });

  it("pixel : chiffres seulement, sinon rien n'est chargé", () => {
    expect(validPixelId("123456789012345")).toBe("123456789012345");
    expect(validPixelId("")).toBeNull();
    expect(validPixelId("123'); alert(1);//")).toBeNull();
  });

  it("retrait de l'accord : cookies de Meta effacés sur le domaine et ses parents", () => {
    expect(expireCookieLines("_fbp", "www.albatre.fr")).toEqual([
      "_fbp=; Path=/; Max-Age=0",
      "_fbp=; Path=/; Max-Age=0; Domain=.www.albatre.fr",
      "_fbp=; Path=/; Max-Age=0; Domain=.albatre.fr",
    ]);
  });
});
