import { describe, expect, it } from "vitest";
import { CONSENT_COOKIE, consentCookie, consentCopy, expireCookieLines, readConsent, validPixelId } from "./consent";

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

describe("textes du bandeau (inciter sans forcer)", () => {
  it("nom et commune viennent des réglages ; finalité et destinataire dits clairement", () => {
    const copy = consentCopy({ companyName: " Albâtre ", city: "Melun", afterLead: false });
    expect(copy.title).toBe("Un coup de pouce pour Albâtre ?");
    expect(copy.intro).toBe("Nous sommes une petite entreprise basée à Melun.");
    expect(copy.text.startsWith("Avec votre accord")).toBe(true);
    expect(copy.text).toContain("pixel de Meta (Facebook, Instagram)");
    expect(copy.text).toContain("Sans accord, rien n'est chargé.");
    expect(copy.note).toContain("6 mois");
    expect(copy.note).toContain("Cookies");
    expect(consentCopy({ companyName: "X", city: null, afterLead: false }).intro).toContain("petite entreprise locale.");
  });

  it("après une demande : remerciement et texte adapté", () => {
    const copy = consentCopy({ companyName: "Albâtre", city: "Melun", afterLead: true });
    expect(copy.title).toBe("Merci pour votre demande !");
    expect(copy.text).toContain("si votre demande vient de nos publicités");
    expect(copy.text).toContain("pour ne garder que celles qui servent");
    expect(copy.text).toContain("Sans accord, rien n'est chargé.");
  });

  it("aucune culpabilisation du refus ni promesse trompeuse", () => {
    for (const afterLead of [false, true]) {
      const all = Object.values(consentCopy({ companyName: "Albâtre", city: "Melun", afterLead })).join(" ").toLowerCase();
      expect(all).not.toMatch(/obligatoire|nécessaire pour|sinon|dommage|refuser/);
    }
  });
});
