import { describe, expect, it } from "vitest";
import { originChannel, parseLeadOrigin, readLeadOrigin, type LeadOrigin } from "./origin";

const base: LeadOrigin = { page: null, landing: null, utm: {}, adClick: null, referrer: null };

describe("origine d'une demande", () => {
  it("garde les chemins, les paramètres de campagne et le domaine d'origine", () => {
    expect(
      parseLeadOrigin(
        {
          page: "/lavage-de-vitres/fontainebleau",
          landing: "/prestations/lavage-vitres-particuliers?utm_source=google&utm_medium=cpc&utm_campaign=vitres-printemps&gclid=1",
          referrer: "www.Google.fr",
        },
        "albatre.fr",
      ),
    ).toEqual({
      page: "/lavage-de-vitres/fontainebleau",
      landing: "/prestations/lavage-vitres-particuliers",
      utm: { source: "google", medium: "cpc", campaign: "vitres-printemps" },
      adClick: "google",
      referrer: "google.fr",
    });
  });

  it("n'enregistre jamais l'identifiant d'un clic ni les autres paramètres", () => {
    const origin = parseLeadOrigin({ landing: "/?fbclid=IwAR0abc123&email=camille%40exemple.fr&tel=0612345678" });
    expect(origin).toEqual({ ...base, landing: "/", adClick: "meta" });
    expect(JSON.stringify(origin)).not.toMatch(/IwAR|camille|0612/);
  });

  it("refuse les valeurs qui ne sont pas des chemins ou des domaines", () => {
    expect(parseLeadOrigin({ page: "https://pirate.example/x", landing: "//pirate.example", referrer: "javascript:alert(1)" })).toBeNull();
    expect(parseLeadOrigin({ page: "/a b", landing: "/\\x", referrer: "pas un domaine" })).toBeNull();
    expect(parseLeadOrigin({})).toBeNull();
    // Notre propre domaine n'est pas un « site d'origine ».
    expect(parseLeadOrigin({ referrer: "www.albatre.fr" }, "albatre.fr")).toBeNull();
    // Valeur de campagne bornée.
    expect(parseLeadOrigin({ landing: `/?utm_source=${"x".repeat(150)}` })?.utm.source).toBeUndefined();
  });

  it("décrit le canal d'arrivée en clair", () => {
    expect(originChannel({ ...base, utm: { source: "facebook", medium: "paid" } })).toBe("facebook / paid");
    expect(originChannel({ ...base, utm: { source: "flyer" } })).toBe("flyer");
    expect(originChannel({ ...base, adClick: "google" })).toBe("Publicité Google");
    expect(originChannel({ ...base, referrer: "google.fr" })).toBe("Recherche Google");
    expect(originChannel({ ...base, referrer: "m.facebook.com" })).toBe("Facebook / Instagram");
    expect(originChannel({ ...base, referrer: "mairie-avon.fr" })).toBe("Lien depuis mairie-avon.fr");
    expect(originChannel(base)).toBe("Accès direct");
  });

  it("relit l'origine enregistrée et ignore une valeur invalide", () => {
    const origin = { ...base, page: "/" };
    expect(readLeadOrigin({ origin })).toEqual(origin);
    expect(readLeadOrigin({ origin: { ...origin, page: "https://x" } })).toBeNull();
    expect(readLeadOrigin({})).toBeNull();
    expect(readLeadOrigin(null)).toBeNull();
  });
});
