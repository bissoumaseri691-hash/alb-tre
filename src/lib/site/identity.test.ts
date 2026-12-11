import { describe, expect, it } from "vitest";
import { SETTINGS_DEFAULTS } from "@/lib/settings";
import {
  buildSiteIdentity,
  businessEntityJsonLd,
  faqJsonLd,
  publicUrl,
  departmentOf,
  localBusinessJsonLd,
  mainCitiesLabel,
  parseDepotLabel,
  parseFrenchAddress,
  phoneHref,
  serializeJsonLd,
  whatsappHref,
  serviceAreaLabel,
} from "./identity";

const societe = (over: Partial<typeof SETTINGS_DEFAULTS.societe> = {}) => ({ ...SETTINGS_DEFAULTS.societe, ...over });
const zone = { depotLabel: "2 Rue Paul Doumer 77000 Melun", depotLat: 48.54013, depotLng: 2.66021, radiusKm: 25 };

describe("identité du site", () => {
  it("adresses : complète, provisoire, commune seule, rien", () => {
    expect(parseFrenchAddress("12 rue des Fleurs, 77190 Dammarie-les-Lys")).toEqual({
      street: "12 rue des Fleurs",
      postcode: "77190",
      city: "Dammarie-les-Lys",
      raw: "12 rue des Fleurs, 77190 Dammarie-les-Lys",
    });
    expect(parseDepotLabel("Melun (77) — adresse du dépôt à préciser")).toEqual({ city: "Melun", departmentCode: "77" });
    expect(parseDepotLabel("Le Mée-sur-Seine")).toEqual({ city: "Le Mée-sur-Seine", departmentCode: null });
    expect(parseDepotLabel("adresse à préciser, voir 12")).toEqual({ city: null, departmentCode: null });
    expect(parseDepotLabel("  ")).toEqual({ city: null, departmentCode: null });
    expect(departmentOf("77000")).toBe("Seine-et-Marne");
    expect(departmentOf("2A004")).toBeNull();
  });

  it("téléphone : lien tel: seulement avec assez de chiffres", () => {
    expect(phoneHref("01 99 00 00 00")).toBe("tel:0199000000");
    expect(phoneHref("+33 6 12 34 56 78")).toBe("tel:+33612345678");
    expect(phoneHref("à venir")).toBeNull();
  });

  it("WhatsApp : lien wa.me au format international, message prérempli ; null si le numéro est illisible", () => {
    expect(whatsappHref("07 12 34 56 78")).toBe(`https://wa.me/33712345678?text=${encodeURIComponent("Bonjour, je souhaite un devis pour le lavage de mes vitres.")}`);
    expect(whatsappHref("+33 7 12 34 56 78")).toMatch(/^https:\/\/wa\.me\/33712345678\?text=/);
    expect(whatsappHref("0033 7 12 34 56 78")).toMatch(/^https:\/\/wa\.me\/33712345678\?/);
    expect(whatsappHref("12 34")).toBeNull();
    expect(whatsappHref("")).toBeNull();
    expect(whatsappHref(undefined)).toBeNull();
  });

  it("valeurs par défaut : nom provisoire signalé, ville tirée de la zone provisoire", () => {
    const id = buildSiteIdentity(societe(), { ...zone, depotLabel: "Melun (77) — adresse du dépôt à préciser" });
    expect(id).toMatchObject({ placeholderName: true, name: "Service de nettoyage", city: "Melun", department: "Seine-et-Marne", radiusKm: 25, phone: null });
    expect(serviceAreaLabel(id)).toBe("Melun et en Seine-et-Marne");
  });

  it("réglages remplis ; centre de zone arrondi (l'adresse du dépôt n'est pas publiée)", () => {
    const id = buildSiteIdentity(societe({ nom: "Albâtre", telephone: "01 99 00 00 00", adresse: "3 place Saint-Jean 77000 Melun" }), zone);
    expect(id).toMatchObject({ name: "Albâtre", placeholderName: false, phoneHref: "tel:0199000000", city: "Melun", areaCenter: { lat: 48.54, lng: 2.66 } });
    expect(buildSiteIdentity(societe({ adresse: "8 avenue Thiers 77000 Melun" }), null)).toMatchObject({ city: "Melun", department: "Seine-et-Marne", radiusKm: null, areaCenter: null });
  });

  it("fiche entreprise : seulement les champs connus, zone en cercle, prestations", () => {
    const id = buildSiteIdentity(societe({ nom: "Albâtre", telephone: "01 99 00 00 00" }), zone);
    const ld = localBusinessJsonLd(id, "https://exemple.fr/", [{ name: "Nettoyage après travaux" }]);
    expect(ld).toMatchObject({
      "@type": "LocalBusiness",
      "@id": "https://exemple.fr/#entreprise",
      name: "Albâtre",
      url: "https://exemple.fr/",
      telephone: "+33199000000",
      areaServed: { "@type": "GeoCircle", geoRadius: 25000, geoMidpoint: { latitude: 48.54, longitude: 2.66 } },
    });
    expect(ld).not.toHaveProperty("email");
    expect(ld).not.toHaveProperty("address");
    expect(JSON.stringify(ld)).not.toContain("Paul Doumer");
  });

  it("fiche entreprise : la commune du siège est publiée, jamais la rue", () => {
    const id = buildSiteIdentity(societe({ nom: "Albâtre", adresse: "3 place Saint-Jean, 77000 Melun" }), zone);
    const ld = localBusinessJsonLd(id, "https://exemple.fr/", []);
    expect(ld).toMatchObject({ address: { "@type": "PostalAddress", postalCode: "77000", addressLocality: "Melun", addressCountry: "FR" } });
    expect(JSON.stringify(ld)).not.toContain("Saint-Jean");
    // Adresse sans code postal lisible : rien n'est publié plutôt que le texte brut.
    const vague = buildSiteIdentity(societe({ nom: "Albâtre", adresse: "3 place Saint-Jean" }), zone);
    expect(JSON.stringify(localBusinessJsonLd(vague, "https://exemple.fr/", []))).not.toContain("Saint-Jean");
  });

  it("secteurs du site : villes principales, nom de zone et département tiré des communes", () => {
    const site = {
      nomZone: "Sud Seine-et-Marne",
      secteurs: [
        { nom: "Secteur Melun", ville: "Melun", communes: ["77288"] },
        { nom: "Secteur Fontainebleau", ville: "Fontainebleau", communes: ["77186"] },
      ],
      afficherTarifs: false, whatsapp: "", devisSousHeures: 0, interventionWeekend: false, debutInterventions: null, afficherVideos: true,
    };
    const id = buildSiteIdentity(societe(), { ...zone, depotLabel: "Centre de zone entre Melun et Fontainebleau" }, site);
    expect(id).toMatchObject({ city: "Melun", department: "Seine-et-Marne", zoneName: "Sud Seine-et-Marne", mainCities: ["Melun", "Fontainebleau"] });
    expect(mainCitiesLabel(id)).toBe("Melun et Fontainebleau");
    expect(mainCitiesLabel({ ...id, mainCities: ["A", "B", "C"] })).toBe("A, B et C");
    expect(mainCitiesLabel(buildSiteIdentity(societe(), zone))).toBe("Melun");
    expect(buildSiteIdentity(societe(), zone, SETTINGS_DEFAULTS.site)).toMatchObject({ zoneName: null, mainCities: [] });
  });

  it("fiche entreprise : cercle de zone et communes mises en avant ; version à imbriquer", () => {
    const id = buildSiteIdentity(societe({ nom: "Albâtre" }), zone);
    const ld = localBusinessJsonLd(id, "https://exemple.fr", [], [{ name: "Avon", url: "https://exemple.fr/lavage-de-vitres/avon" }]);
    expect(ld.areaServed).toEqual([
      expect.objectContaining({ "@type": "GeoCircle" }),
      { "@type": "City", name: "Avon", url: "https://exemple.fr/lavage-de-vitres/avon" },
    ]);
    const entity = businessEntityJsonLd(id, "https://exemple.fr");
    expect(entity).not.toHaveProperty("@context");
    expect(entity).toMatchObject({ "@type": "LocalBusiness", "@id": "https://exemple.fr/#entreprise" });
  });

  it("fiches ailleurs (Google, PagesJaunes…) : publiées en « sameAs » si l'adresse est valide ; lien d'avis", () => {
    const id = buildSiteIdentity(
      societe({
        nom: "Albâtre",
        lienFicheGoogle: "https://maps.app.goo.gl/AbCdEf",
        lienPagesJaunes: "https://www.pagesjaunes.fr/pros/12345678",
        lienFacebook: "javascript:alert(1)",
        lienInstagram: "pas une adresse",
        lienAvisGoogle: "https://g.page/r/abc/review",
      }),
      zone,
    );
    expect(id.profiles).toEqual([
      { kind: "google", label: "Google", url: "https://maps.app.goo.gl/AbCdEf" },
      { kind: "pagesjaunes", label: "PagesJaunes", url: "https://www.pagesjaunes.fr/pros/12345678" },
    ]);
    expect(id.reviewUrl).toBe("https://g.page/r/abc/review");
    expect(localBusinessJsonLd(id, "https://exemple.fr").sameAs).toEqual(["https://maps.app.goo.gl/AbCdEf", "https://www.pagesjaunes.fr/pros/12345678"]);
    expect(localBusinessJsonLd(buildSiteIdentity(societe(), zone), "https://exemple.fr")).not.toHaveProperty("sameAs");
    expect(publicUrl("ftp://x.fr")).toBeNull();
  });

  it("questions fréquentes : balisage FAQPage identique au texte affiché", () => {
    expect(faqJsonLd([])).toBeNull();
    expect(faqJsonLd([{ question: "Le devis est-il payant ?", answer: "Non." }])).toEqual({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [{ "@type": "Question", name: "Le devis est-il payant ?", acceptedAnswer: { "@type": "Answer", text: "Non." } }],
    });
  });

  it("données structurées : aucune balise ne peut sortir du script", () => {
    const out = serializeJsonLd({ name: "</script><script>alert(1)</script> & co " });
    expect(out).not.toMatch(/[<>]/);
    expect(out).not.toContain("&");
    expect(JSON.parse(out)).toEqual({ name: "</script><script>alert(1)</script> & co " });
  });
});
