import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SETTINGS_DEFAULTS, type SettingValue } from "@/lib/settings";
import {
  COMPANY_NAME_PLACEHOLDER,
  DEFAULT_BRAND_COLOR,
  describeController,
  displayCompanyName,
  isCompanyNameConfigured,
  safeBrandColor,
} from "./identity";
import { PURPOSES, RETENTION, RIGHTS, SUBPROCESSORS } from "./policy";

type Societe = SettingValue<"societe">;

const loadPublicCompany = vi.fn<() => Promise<{ societe: Societe; fromDatabase: boolean }>>();
vi.mock("./company", () => ({ loadPublicCompany: () => loadPublicCompany() }));

const CONFIGURED: Societe = {
  ...SETTINGS_DEFAULTS.societe,
  nom: "Nettoyage Test",
  raisonSociale: "Nettoyage Test SAS",
  siret: "123 456 789 00012",
  adresse: "1 rue de l'Essai, 77000 Melun",
  email: "contact@nettoyage-test.fr",
  telephone: "01 64 00 00 00",
  couleurPrincipale: "#123abc",
};

describe("identité de la société", () => {
  it("reconnaît le nom non renseigné", () => {
    expect(isCompanyNameConfigured(COMPANY_NAME_PLACEHOLDER)).toBe(false);
    expect(isCompanyNameConfigured("   ")).toBe(false);
    expect(isCompanyNameConfigured("Nettoyage Test")).toBe(true);
  });

  it("affiche un libellé neutre tant que le nom n'est pas défini", () => {
    expect(displayCompanyName(SETTINGS_DEFAULTS.societe)).toBe("Service de nettoyage");
    expect(displayCompanyName({ nom: "  Nettoyage Test " })).toBe("Nettoyage Test");
  });

  it("n'accepte qu'une couleur hexadécimale (pas d'injection CSS)", () => {
    expect(safeBrandColor("#123abc")).toBe("#123abc");
    expect(safeBrandColor("#FFF")).toBe("#FFF");
    expect(safeBrandColor("red; background:url(https://x)")).toBe(DEFAULT_BRAND_COLOR);
    expect(safeBrandColor("#12345")).toBe(DEFAULT_BRAND_COLOR);
    expect(safeBrandColor(undefined)).toBe(DEFAULT_BRAND_COLOR);
  });

  it("liste les informations manquantes du responsable du traitement", () => {
    const empty = describeController(SETTINGS_DEFAULTS.societe);
    expect(empty.name).toContain("à compléter");
    expect(empty.missing).toEqual([
      "nom de la société",
      "raison sociale",
      "SIRET",
      "adresse du siège",
      "email de contact",
    ]);
    const full = describeController(CONFIGURED);
    expect(full.missing).toEqual([]);
    expect(full).toMatchObject({ name: "Nettoyage Test", siret: "123 456 789 00012", email: "contact@nettoyage-test.fr" });
  });
});

describe("contenu de la politique (exigences du cahier des charges)", () => {
  it("prévoit 3 ans après le dernier contact pour les prospects", () => {
    const prospects = RETENTION.find((r) => r.category.toLowerCase().includes("prospect"));
    expect(prospects?.duration).toMatch(/3 ans à compter du dernier contact/);
  });

  it("couvre les finalités demandes, devis, relances et avis", () => {
    const text = PURPOSES.map((p) => p.purpose).join(" ").toLowerCase();
    for (const word of ["demande", "devis", "relancer", "avis"]) expect(text).toContain(word);
    for (const p of PURPOSES) expect(p.legalBasis).toMatch(/art\. 6\.1\.[abcf]/);
  });

  it("liste tous les sous-traitants prévus", () => {
    const names = SUBPROCESSORS.map((s) => s.name);
    for (const expected of ["Supabase", "Anthropic", "Meta", "Resend", "Brevo", "Telegram", "Inngest", "Vercel", "Sentry"]) {
      expect(names.some((n) => n.includes(expected))).toBe(true);
    }
    const telegram = SUBPROCESSORS.find((s) => s.name === "Telegram");
    expect(telegram?.data).toMatch(/jamais le téléphone ni l'adresse/);
  });

  it("présente les droits d'accès, de rectification, d'effacement et d'opposition", () => {
    const rights = RIGHTS.map((r) => r.right);
    for (const r of ["Accès", "Rectification", "Effacement", "Opposition"]) expect(rights).toContain(r);
  });
});

describe("rendu des pages publiques", () => {
  beforeEach(() => {
    loadPublicCompany.mockReset();
  });

  it("la politique affiche l'identité réglée en base et toutes les sections", async () => {
    loadPublicCompany.mockResolvedValue({ societe: CONFIGURED, fromDatabase: true });
    const { default: ConfidentialitePage } = await import("./page");
    const html = renderToStaticMarkup(await ConfidentialitePage());

    expect(html).not.toContain("à faire relire");
    expect(html).not.toContain("Informations encore à renseigner");
    expect(html).toContain("Nettoyage Test SAS");
    expect(html).toContain("123 456 789 00012");
    expect(html).toContain("mailto:contact@nettoyage-test.fr");
    expect(html).not.toContain("Assistant automatique");
    expect(html).toContain("Vous n&#x27;échangez jamais avec une");
    expect(html).toContain("3 ans à compter du dernier contact");
    expect(html).toContain("CNIL");
    expect(html).toContain("Tant que vous n&#x27;avez pas accepté, le pixel n&#x27;est pas chargé du tout");
    for (const s of SUBPROCESSORS) expect(html).toContain(s.name);
    expect(html).not.toContain("Informations encore à renseigner");
  });

  it("la politique signale les réglages manquants", async () => {
    loadPublicCompany.mockResolvedValue({ societe: SETTINGS_DEFAULTS.societe, fromDatabase: false });
    const { default: ConfidentialitePage } = await import("./page");
    const html = renderToStaticMarkup(await ConfidentialitePage());
    expect(html).toContain("Informations encore à renseigner dans les réglages");
    expect(html).toContain("[à compléter : email de contact]");
    expect(html).not.toContain(COMPANY_NAME_PLACEHOLDER);
  });

  it("la politique est indexable", async () => {
    const { metadata } = await import("./page");
    expect(metadata.robots).toEqual({ index: true, follow: true });
  });

  it("la mise en page publique affiche le nom, la couleur et le lien de confidentialité", async () => {
    loadPublicCompany.mockResolvedValue({ societe: CONFIGURED, fromDatabase: true });
    const { default: PublicLayout } = await import("../layout");
    const html = renderToStaticMarkup(await PublicLayout({ children: "contenu-de-test" }));
    expect(html).toContain("Nettoyage Test");
    expect(html).toContain("--brand:#123abc");
    expect(html).toContain('href="/confidentialite"');
    expect(html).toContain('href="tel:0164000000"');
    expect(html).toContain("contenu-de-test");
  });

  it("la mise en page publique reste neutre si la base est indisponible", async () => {
    loadPublicCompany.mockResolvedValue({
      societe: { ...SETTINGS_DEFAULTS.societe, couleurPrincipale: "javascript:alert(1)" },
      fromDatabase: false,
    });
    const { default: PublicLayout } = await import("../layout");
    const html = renderToStaticMarkup(await PublicLayout({ children: null }));
    expect(html).toContain("Service de nettoyage");
    expect(html).toContain(`--brand:${DEFAULT_BRAND_COLOR}`);
    expect(html).not.toContain("tel:");
  });
});
