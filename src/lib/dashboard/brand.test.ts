import { describe, expect, it } from "vitest";
import {
  COMPANY_NAME_FALLBACK,
  DEFAULT_BRAND_COLOR,
  brandCssVariables,
  brandStyle,
  companyDisplayName,
  contrastRatio,
  isCompanyNameConfigured,
  isHexColor,
  relativeLuminance,
  resolveBrandColor,
} from "./brand";

const WHITE = "#ffffff";
const PAGE_BACKGROUND = "#f3efe7";

describe("validation de la couleur de la société", () => {
  it("accepte un code hexadécimal à 3 ou 6 chiffres et le normalise", () => {
    expect(resolveBrandColor("#123abc")).toBe("#123abc");
    expect(resolveBrandColor("#123ABC")).toBe("#123abc");
    expect(resolveBrandColor("  #1A2b3C ")).toBe("#1a2b3c");
    expect(resolveBrandColor("#FA3")).toBe("#ffaa33");
    // Les espaces autour (retour à la ligne compris) sont retirés : la sortie est toujours propre.
    expect(resolveBrandColor("#123abc\n")).toBe("#123abc");
    expect(isHexColor("#fff")).toBe(true);
    expect(isHexColor("#0f766e")).toBe(true);
  });

  it("retombe sur la couleur par défaut pour toute autre valeur", () => {
    const invalid = [
      undefined,
      null,
      "",
      "   ",
      "0f766e",
      "#12345",
      "#1234567",
      "#12345678",
      "#ggg",
      "red",
      "rgb(255, 0, 0)",
      "var(--danger)",
      "#fff; background: url(https://attaquant.example/x)",
      "#fff}body{display:none}",
      "#123abc\n#fff",
      "javascript:alert(1)",
    ];
    for (const value of invalid) {
      expect(resolveBrandColor(value)).toBe(DEFAULT_BRAND_COLOR);
      expect(brandCssVariables(value)["--brand"]).toBe(DEFAULT_BRAND_COLOR);
    }
    expect(isHexColor(123)).toBe(false);
    expect(isHexColor("#12345")).toBe(false);
  });

  it("ne produit que des codes hexadécimaux (rien d'injectable dans un attribut style)", () => {
    for (const value of ["#123abc", "#FFF", "red; --x: url(x)", null, "#facc15", "#000"]) {
      for (const cssValue of Object.values(brandCssVariables(value))) {
        expect(cssValue).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });
});

describe("contraste", () => {
  it("calcule la luminance et le rapport de contraste WCAG", () => {
    expect(relativeLuminance("#000000")).toBe(0);
    expect(relativeLuminance(WHITE)).toBeCloseTo(1, 5);
    expect(contrastRatio("#000000", WHITE)).toBeCloseTo(21, 5);
    expect(contrastRatio(WHITE, "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#777777")).toBe(1);
    // Valeur de référence : la couleur par défaut (Encre de la charte) sur blanc.
    expect(contrastRatio(DEFAULT_BRAND_COLOR, WHITE)).toBeCloseTo(14.42, 1);
  });
});

describe("variables CSS de marque", () => {
  it("couleur par défaut : inchangée, texte blanc", () => {
    expect(brandCssVariables(undefined)).toEqual({
      "--brand": DEFAULT_BRAND_COLOR,
      "--brand-foreground": WHITE,
      "--brand-ink": DEFAULT_BRAND_COLOR,
      "--ring": DEFAULT_BRAND_COLOR,
    });
    expect(brandCssVariables(DEFAULT_BRAND_COLOR)).toEqual(brandCssVariables(undefined));
  });

  it("couleur foncée : conservée telle quelle, y compris pour le texte", () => {
    const navy = brandCssVariables("#1E3A8A");
    expect(navy["--brand"]).toBe("#1e3a8a");
    expect(navy["--brand-foreground"]).toBe(WHITE);
    expect(navy["--brand-ink"]).toBe("#1e3a8a");
    expect(navy["--ring"]).toBe("#1e3a8a");
  });

  it("couleur claire (jaune) : fond conservé, texte foncé dessus, encre assombrie", () => {
    const yellow = brandCssVariables("#facc15");
    expect(yellow["--brand"]).toBe("#facc15");
    expect(yellow["--brand-foreground"]).toBe("#0f172a");
    expect(yellow["--brand-ink"]).not.toBe("#facc15");
    expect(contrastRatio(yellow["--brand-ink"], WHITE)).toBeGreaterThanOrEqual(4.5);
  });

  it("couleur quasi blanche : ignorée (boutons invisibles sur une carte)", () => {
    for (const value of ["#ffffff", "#fff", "#f8fafc", "#fef9c3"]) {
      expect(brandCssVariables(value)).toEqual(brandCssVariables(undefined));
    }
  });

  it("garantit un texte lisible pour n'importe quelle couleur", () => {
    const samples = [
      "#000000",
      "#0f766e",
      "#1d4ed8",
      "#0ea5e9",
      "#22c55e",
      "#84cc16",
      "#facc15",
      "#f97316",
      "#ef4444",
      "#ec4899",
      "#a855f7",
      "#94a3b8",
      "#e2e8f0",
      "#7f1d1d",
      "#fde047",
      "#2e9e8f",
    ];
    for (const sample of samples) {
      const vars = brandCssVariables(sample);
      // Texte posé sur la couleur de marque (bouton principal).
      expect(contrastRatio(vars["--brand-foreground"], vars["--brand"]), `texte sur ${sample}`).toBeGreaterThanOrEqual(4.5);
      // Couleur de marque utilisée en texte sur une carte et sur le fond de page.
      expect(contrastRatio(vars["--brand-ink"], WHITE), `encre ${sample} sur carte`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(vars["--brand-ink"], PAGE_BACKGROUND), `encre ${sample} sur fond`).toBeGreaterThanOrEqual(4.5);
      // Contour de focus : au moins 3:1 (composant d'interface).
      expect(contrastRatio(vars["--ring"], WHITE), `focus ${sample}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("brandStyle renvoie les mêmes variables, utilisables dans un attribut style", () => {
    expect(brandStyle("#123abc")).toEqual(brandCssVariables("#123abc"));
  });
});

describe("nom de la société", () => {
  it("reconnaît un nom non renseigné", () => {
    expect(isCompanyNameConfigured("[NOM_SOCIETE]")).toBe(false);
    expect(isCompanyNameConfigured("  [à définir] ")).toBe(false);
    expect(isCompanyNameConfigured("")).toBe(false);
    expect(isCompanyNameConfigured("   ")).toBe(false);
    expect(isCompanyNameConfigured(null)).toBe(false);
    expect(isCompanyNameConfigured("Nettoyage Test")).toBe(true);
  });

  it("affiche le nom, ou un libellé neutre", () => {
    expect(companyDisplayName("  Nettoyage Test ")).toBe("Nettoyage Test");
    expect(companyDisplayName("[NOM_SOCIETE]")).toBe(COMPANY_NAME_FALLBACK);
    expect(companyDisplayName(undefined, "Tableau de bord")).toBe("Tableau de bord");
  });
});
