import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { SETTINGS_DEFAULTS } from "@/lib/settings";
import { buildContractDocument, contractPdfFilename, contractPrice, quoteFrequency, readContractDocument, type ContractBuildInput } from "./contract";
import { earlyStartRequest, renderContractPdf, withdrawalFormLines } from "./contract-pdf";
import type { QuoteDocument } from "./document";

const QUOTE: QuoteDocument = {
  version: 1,
  numero: "D2026-0007",
  dateEmission: "2026-12-07",
  dateValidite: "2027-01-06",
  validiteJours: 30,
  societe: {
    nom: "Albâtre",
    raisonSociale: "Seri BISSOUMA EI",
    formeJuridique: "Entrepreneur individuel",
    siret: "918 771 320 00036",
    rcs: "RNE",
    adresse: "12 rue des Lilas, 77000 Melun",
    telephone: "06 00 00 00 00",
    email: "contact@exemple.fr",
    siteWeb: "https://albatre.exemple.fr/",
    assuranceRcPro: "",
    couleur: "#1B2A3A",
  },
  client: { nom: "Léa Durand", societe: null, siret: null, adresseIntervention: "12 rue des Lilas, 77000 Melun" },
  prestation: "Lavage des vitres",
  descriptif: null,
  lignes: [
    { libelle: "Fenêtres (2 côtés)", quantite: 6, prixUnitaireCents: 1000, montantCents: 6000 },
    { libelle: "Remise passage régulier (-10 %)", quantite: null, prixUnitaireCents: null, montantCents: -600 },
  ],
  totalHtCents: 5400,
  tauxTvaBp: null,
  tvaCents: 0,
  totalTtcCents: 5400,
  mentionTva: "TVA non applicable, art. 293 B du CGI",
  creditImpot: null,
  passagesSuivants: null,
  conditionsPaiement: "Paiement à la fin de chaque passage.",
};

function build(overrides: Partial<ContractBuildInput> = {}) {
  return buildContractDocument({ quote: QUOTE, frequency: "trimestriel", clientType: "particulier", terms: SETTINGS_DEFAULTS.contrat, ...overrides });
}

const text = (doc: ReturnType<typeof build>) => doc.articles.map((a) => `${a.titre}\n${a.texte}`).join("\n\n");
const titles = (doc: ReturnType<typeof build>) => doc.articles.map((a) => a.titre);

describe("buildContractDocument", () => {
  it("reprend la référence, la formule et les montants du devis figé", () => {
    const doc = build();
    expect(doc.reference).toBe("D2026-0007");
    expect(doc.formule).toBe("Quatre saisons");
    expect(doc.passagesParAn).toBe(4);
    expect(doc.prix.parPassage).toEqual({ htCents: 5400, ttcCents: 5400 });
    expect(doc.prix.premierPassage).toBeNull();
    expect(doc.prix.annuelTtcCents).toBe(4 * 5400);
    // Le schéma relit ce qu'il écrit (contenu figé dans quotes.inputs.contrat).
    expect(readContractDocument({ inputs: { contrat: doc } })).toEqual(doc);
    expect(readContractDocument({ inputs: {} })).toBeNull();
  });

  it("seules les lignes positives sont listées comme prestations (pas la remise)", () => {
    const article = build().articles.find((a) => a.titre === "Prestations comprises à chaque passage");
    expect(article?.texte).toContain("- Fenêtres (2 côtés)");
    expect(article?.texte).not.toContain("Remise");
  });

  it("offre de bienvenue : 1er passage à part, puis le prix courant, estimation annuelle cohérente", () => {
    const doc = build({ quote: { ...QUOTE, totalHtCents: 4320, totalTtcCents: 4320, passagesSuivants: { totalHtCents: 5400, totalTtcCents: 5400, mention: "…" } } });
    expect(doc.prix.premierPassage).toEqual({ htCents: 4320, ttcCents: 4320 });
    expect(doc.prix.parPassage).toEqual({ htCents: 5400, ttcCents: 5400 });
    expect(doc.prix.annuelTtcCents).toBe(4320 + 3 * 5400);
    const prix = doc.articles.find((a) => a.titre === "Prix")?.texte ?? "";
    expect(prix).toContain("Premier passage (offre de bienvenue) : 43,20");
    expect(prix).toContain("Passages suivants : 54,00");
  });

  it("remise dès le 2e passage : 1er passage sans la remise, puis le prix courant", () => {
    const doc = build({ quote: { ...QUOTE, totalHtCents: 6000, totalTtcCents: 6000, passagesSuivants: { totalHtCents: 5400, totalTtcCents: 5400, mention: "…" } } });
    expect(doc.prix.annuelTtcCents).toBe(6000 + 3 * 5400);
    const prix = doc.articles.find((a) => a.titre === "Prix")?.texte ?? "";
    expect(prix).toContain("Premier passage (sans la remise de passage régulier) : 60,00");
    expect(prix).not.toContain("offre de bienvenue");
    expect(prix).toContain("Passages suivants : 54,00");
  });

  it("franchise de TVA : montants sans « TTC » ; TVA facturée : TTC et HT", () => {
    expect(text(build())).not.toMatch(/TTC/);
    expect(contractPrice({ htCents: 9000, ttcCents: 10800 }, 2000)).toMatch(/^108,00\s€ TTC \(90,00\s€ HT\)$/);
    const vat = build({ quote: { ...QUOTE, totalHtCents: 9000, tvaCents: 1800, totalTtcCents: 10800, tauxTvaBp: 2000, mentionTva: null } });
    expect(text(vat)).toMatch(/108,00\s€ TTC \(90,00\s€ HT\) par passage/);
  });

  it("particulier : rétractation, médiateur (à compléter tant qu'il manque) ; professionnel : ni l'un ni l'autre", () => {
    const consumer = build();
    expect(consumer.consommateur).toBe(true);
    expect(titles(consumer)).toContain("Droit de rétractation");
    expect(text(consumer)).toContain("médiateur de la consommation");
    expect(text(consumer)).toContain("[à compléter]");

    const withMediator = build({ terms: { ...SETTINGS_DEFAULTS.contrat, mediateur: "Médiateur Exemple, 1 rue X, 75000 Paris" } });
    expect(text(withMediator)).toContain("Médiateur Exemple");
    expect(text(withMediator)).not.toContain("[à compléter]");

    const pro = build({ clientType: "pro" });
    expect(pro.consommateur).toBe(false);
    expect(titles(pro)).not.toContain("Droit de rétractation");
    expect(text(pro)).not.toContain("médiateur");
    expect(text(pro)).toContain("juridiction compétente");
  });

  it("durée : sans engagement par défaut ; engagement ferme = reconduction tacite et information L215-1 (particulier)", () => {
    const free = build().articles.find((a) => a.titre === "Durée et résiliation")?.texte ?? "";
    expect(free).toContain("sans durée minimale d'engagement");
    expect(free).toContain("préavis de 30 jours");

    const terms = { ...SETTINGS_DEFAULTS.contrat, dureeMois: 12 };
    const fixed = build({ terms }).articles.find((a) => a.titre === "Durée et résiliation")?.texte ?? "";
    expect(fixed).toContain("conclu pour 12 mois");
    expect(fixed).toContain("L215-1");
    const fixedPro = build({ terms, clientType: "pro" }).articles.find((a) => a.titre === "Durée et résiliation")?.texte ?? "";
    expect(fixedPro).not.toContain("L215-1");
  });

  it("rythme : pas de redite pour la formule semestrielle", () => {
    const article = build({ frequency: "semestriel" }).articles.find((a) => a.titre === "Fréquence et rendez-vous")?.texte ?? "";
    expect(article).toContain("2 passages par an.");
    expect(article).not.toContain("soit 2 passages");
    const monthly = build({ frequency: "mensuel" }).articles.find((a) => a.titre === "Fréquence et rendez-vous")?.texte ?? "";
    expect(monthly).toContain("1 passage par mois, soit 12 passages par an.");
  });

  it("garantie et clauses particulières : articles présents seulement s'ils sont renseignés", () => {
    expect(titles(build())).toContain("Garantie");
    const none = build({ terms: { ...SETTINGS_DEFAULTS.contrat, garantie: " " } });
    expect(titles(none)).not.toContain("Garantie");
    expect(titles(none)).not.toContain("Clauses particulières");
    const extra = build({ terms: { ...SETTINGS_DEFAULTS.contrat, clausesSupplementaires: "Clé laissée chez le gardien." } });
    expect(titles(extra).at(-1)).toBe("Clauses particulières");
  });

  it("crédit d'impôt : mention de l'attestation fiscale annuelle", () => {
    const sap = build({ quote: { ...QUOTE, creditImpot: { creditCents: 2700, resteAChargeCents: 2700, mention: "…" } } });
    expect(text(sap)).toContain("attestation fiscale annuelle");
    expect(text(build())).not.toContain("attestation fiscale");
  });
});

describe("quoteFrequency", () => {
  it("lit la fréquence enregistrée avec l'entrée du moteur", () => {
    expect(quoteFrequency({ entree: { details: { frequence: "mensuel" } } })).toBe("mensuel");
    expect(quoteFrequency({ entree: { details: { frequence: "une_fois" } } })).toBe("une_fois");
    expect(quoteFrequency({ entree: { details: {} } })).toBeNull();
    expect(quoteFrequency(null)).toBeNull();
    expect(quoteFrequency({ entree: { details: { frequence: "hebdo" } } })).toBeNull();
  });
});

describe("renderContractPdf", () => {
  it("particulier : le contrat, puis le formulaire de rétractation sur une page à part", async () => {
    const doc = build();
    const bytes = await renderContractPdf(doc);
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getTitle()).toBe("Contrat d'entretien D2026-0007");
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(2);
    const pro = await PDFDocument.load(await renderContractPdf(build({ clientType: "pro" })));
    // Sans annexe pour un professionnel.
    expect(pro.getPageCount()).toBeLessThan(pdf.getPageCount());
  });

  it("même contenu → mêmes octets", async () => {
    const doc = build();
    expect(Buffer.from(await renderContractPdf(doc)).equals(Buffer.from(await renderContractPdf(doc)))).toBe(true);
  });

  it("textes longs et caractères hors WinAnsi : le rendu n'échoue pas", async () => {
    const terms = { ...SETTINGS_DEFAULTS.contrat, clausesSupplementaires: "Clause → très longue ✓ ".repeat(120) };
    const bytes = await renderContractPdf(build({ terms }));
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThanOrEqual(3);
  });

  it("formulaire type : destinataire et référence du contrat déjà remplis", () => {
    const form = withdrawalFormLines(build());
    expect(form.recipient).toBe("Seri BISSOUMA EI, 12 rue des Lilas, 77000 Melun, contact@exemple.fr");
    expect(form.intro.join(" ")).toContain("réf. D2026-0007");
    expect(earlyStartRequest()).toContain("14 jours");
  });

  it("nom du fichier", () => {
    expect(contractPdfFilename({ reference: "D2026-0007" })).toBe("contrat-D2026-0007.pdf");
  });
});
