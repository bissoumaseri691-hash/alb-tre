/**
 * PDF d'un devis numéroté (A4), produit UNIQUEMENT à partir du contenu figé (`document.ts`).
 * Bibliothèque `pdf-lib` (JavaScript pur, compatible avec les fonctions Vercel), polices standard
 * Helvetica : un caractère hors du jeu WinAnsi est remplacé plutôt que de faire échouer le rendu.
 * Champ obligatoire vide : « [à compléter] » bien visible (comme les mentions légales du site).
 * L'assurance RC Pro n'est pas obligatoire pour le lavage de vitres : sans assurance renseignée, la
 * ligne est omise (rien de faux ni de rouge sur le devis du client).
 *
 * Mise en page épurée (6 décembre 2026) : logo de la charte en tracé vectoriel, grille de trois
 * colonnes (numéro et dates, émetteur, client, lieu), tableau à filets fins, total mis en avant,
 * conditions et bon pour accord côte à côte, mentions d'identité (forme, SIRET, immatriculation)
 * en pied de chaque page. Seul le CONTENU est figé : la mise en page peut évoluer, un devis
 * numéroté garde ses textes et ses montants.
 */
import { PDFDocument, StandardFonts } from "pdf-lib";
import { formatEuros, formatPercent } from "@/lib/pricing/money";
import type { QuoteDocument } from "./document";
import {
  DANGER,
  INK,
  MARGIN,
  MUTED,
  RIGHT,
  SLATE,
  SOFT,
  TO_COMPLETE,
  TOP,
  Writer,
  addressLines,
  drawDocumentHeader,
  drawLogoMark,
  drawPageFooters,
  frenchDate,
  hexToRgb,
  wrapText,
  type Fonts,
} from "./pdf-layout";

export { addressLines, frenchDate, wrapText } from "./pdf-layout";

const COL = { label: MARGIN, qty: 368, unit: 458, amount: RIGHT };
const LABEL_WIDTH = 290;
const ROW_LEADING = 13;

function tableHeader(w: Writer): void {
  w.ensure(30);
  w.label("Désignation", COL.label);
  w.label("Qté", COL.qty, { align: "right" });
  w.label("Prix unit. HT", COL.unit, { align: "right" });
  w.label("Montant HT", COL.amount, { align: "right" });
  w.y -= 8;
  w.rule({ color: INK, thickness: 0.8 });
  w.y -= 19;
}

function quantityText(q: number | null): string {
  if (q === null) return "";
  return Number.isInteger(q) ? String(q) : q.toFixed(2).replace(".", ",");
}

/**
 * Lignes du bloc « Conditions ». Paiement vide : « [à compléter] » (le devis ne doit pas partir
 * ainsi). Assurance vide : ligne omise, la mention n'étant due que si l'assurance est obligatoire.
 */
export function quoteConditions(
  doc: Pick<QuoteDocument, "validiteJours" | "dateValidite" | "conditionsPaiement"> & { societe: Pick<QuoteDocument["societe"], "assuranceRcPro"> },
): string[] {
  const paiement = doc.conditionsPaiement?.trim() || TO_COMPLETE;
  const assurance = doc.societe.assuranceRcPro.trim();
  return [
    `Devis valable ${doc.validiteJours} jours, jusqu'au ${frenchDate(doc.dateValidite)}.`,
    `Conditions de paiement : ${paiement}`,
    ...(assurance ? [`Assurance responsabilité civile professionnelle : ${assurance}`] : []),
  ];
}

/**
 * Mentions d'identité du pied de page (chaque page) : raison sociale, forme juridique, SIRET,
 * immatriculation, site. SIRET vide : « [à compléter] » bien visible.
 */
export function quoteLegalLines(
  societe: Pick<QuoteDocument["societe"], "nom" | "raisonSociale" | "formeJuridique" | "siret" | "rcs" | "siteWeb">,
): string[] {
  const siret = societe.siret.trim() || TO_COMPLETE;
  const site = societe.siteWeb.trim().replace(/^https?:\/\//, "").replace(/\/$/, "");
  return [
    [societe.raisonSociale.trim() || societe.nom.trim(), societe.formeJuridique.trim(), `SIRET ${siret}`].filter(Boolean).join(" · "),
    [societe.rcs.trim(), site].filter(Boolean).join(" · "),
  ].filter(Boolean);
}

/** PDF du devis (octets). Mêmes données → même document. */
export async function renderQuotePdf(doc: QuoteDocument): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const issued = new Date(`${doc.dateEmission}T12:00:00Z`);
  pdf.setTitle(`Devis ${doc.numero}`);
  pdf.setAuthor(doc.societe.nom);
  pdf.setSubject(doc.prestation);
  pdf.setCreator(doc.societe.nom);
  pdf.setProducer(doc.societe.nom);
  pdf.setCreationDate(issued);
  pdf.setModificationDate(issued);
  pdf.setLanguage("fr-FR");

  const fonts: Fonts = { regular: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
  const brand = hexToRgb(doc.societe.couleur);
  const s = doc.societe;
  let inTable = false;
  const w = new Writer(pdf, fonts, (writer) => {
    // Page suivante : rappel discret (logo, numéro), puis l'en-tête du tableau s'il continue.
    drawLogoMark(writer.page, MARGIN, TOP, 18);
    writer.text(`Devis N° ${doc.numero} (suite)`, RIGHT, { size: 8, color: MUTED, align: "right", y: TOP - 12 });
    writer.y = TOP - 44;
    if (inTable) tableHeader(writer);
  });

  // --- En-tête : logo et nom à gauche, « Devis » à droite ---------------------------------------
  drawDocumentHeader(w, { companyName: s.nom, title: "DEVIS", titleColor: brand });

  // --- Grille d'informations : trois colonnes alignées -------------------------------------------
  const colWidth = (RIGHT - MARGIN) / 3;
  const colX = [MARGIN, MARGIN + colWidth, MARGIN + 2 * colWidth];
  const textWidth = colWidth - 18;

  w.label("Numéro", colX[0]);
  w.label("Émis le", colX[1]);
  w.label("Valable jusqu'au", colX[2]);
  w.text(doc.numero, colX[0], { size: 10, bold: true, color: INK, y: w.y - 15 });
  w.text(frenchDate(doc.dateEmission), colX[1], { size: 10, color: INK, y: w.y - 15 });
  w.text(frenchDate(doc.dateValidite), colX[2], { size: 10, color: INK, y: w.y - 15 });
  w.y -= 43;

  type Cell = { text: string; bold?: boolean };
  const issuer: Cell[] = [
    { text: s.raisonSociale.trim() || s.nom, bold: true },
    { text: addressLines(s.adresse) || TO_COMPLETE },
    ...(s.telephone.trim() ? [{ text: s.telephone.trim() }] : []),
    ...(s.email.trim() ? [{ text: s.email.trim() }] : []),
  ];
  const clientNames = [doc.client.societe, doc.client.nom].filter((l): l is string => Boolean(l && l.trim()));
  const client: Cell[] = [
    ...clientNames.map((text, i) => ({ text, bold: i === 0 })),
    ...(doc.client.siret ? [{ text: `SIRET ${doc.client.siret}` }] : []),
  ];
  const place: Cell[] = [{ text: addressLines(doc.client.adresseIntervention ?? "") || TO_COMPLETE }];
  const columns: Array<[string, Cell[]]> = [
    ["Émetteur", issuer],
    ["Client", client],
    ["Lieu d'intervention", place],
  ];
  const blockTop = w.y;
  let blockBottom = blockTop;
  columns.forEach(([title, cells], i) => {
    w.label(title, colX[i], { y: blockTop });
    let y = blockTop - 15;
    for (const cell of cells) {
      for (const line of wrapText(cell.bold ? fonts.bold : fonts.regular, cell.text, 9.5, textWidth)) {
        w.text(line, colX[i], { size: 9.5, bold: cell.bold, color: line.includes(TO_COMPLETE) ? DANGER : cell.bold ? INK : SLATE, y });
        y -= ROW_LEADING;
      }
    }
    blockBottom = Math.min(blockBottom, y);
  });
  w.y = blockBottom - 24;

  // --- Objet et descriptif ---------------------------------------------------------------------
  w.ensure(60);
  w.label("Objet", MARGIN);
  w.y -= 19;
  w.text(doc.prestation, MARGIN, { size: 15, bold: true, color: INK });
  w.y -= 18;
  if (doc.descriptif) {
    w.paragraph(doc.descriptif, MARGIN, RIGHT - MARGIN, { size: 9.5, color: SLATE });
  }
  w.y -= 16;

  // --- Lignes ------------------------------------------------------------------------------------
  inTable = true;
  tableHeader(w);
  for (const line of doc.lignes) {
    const labelLines = wrapText(fonts.regular, line.libelle, 9.5, LABEL_WIDTH);
    const height = Math.max(1, labelLines.length) * ROW_LEADING + 14;
    w.ensure(height);
    const rowTop = w.y;
    labelLines.forEach((l, i) => w.text(l, COL.label, { size: 9.5, color: INK, y: rowTop - i * ROW_LEADING }));
    w.text(quantityText(line.quantite), COL.qty, { size: 9.5, align: "right", y: rowTop });
    if (line.prixUnitaireCents !== null) w.text(formatEuros(line.prixUnitaireCents), COL.unit, { size: 9.5, align: "right", y: rowTop });
    w.text(formatEuros(line.montantCents), COL.amount, { size: 9.5, color: INK, align: "right", y: rowTop });
    w.y = rowTop - (Math.max(1, labelLines.length) - 1) * ROW_LEADING - 8;
    w.rule();
    w.y -= 16;
  }
  inTable = false;

  // --- Totaux ------------------------------------------------------------------------------------
  const totalsX = RIGHT - 215;
  const totalLabel = doc.tauxTvaBp === null ? "Total à payer" : "Total TTC";
  const before: Array<{ label: string; value: string }> = [{ label: "Total HT", value: formatEuros(doc.totalHtCents) }];
  if (doc.tauxTvaBp !== null) before.push({ label: `TVA (${formatPercent(doc.tauxTvaBp)})`, value: formatEuros(doc.tvaCents) });
  w.ensure(before.length * 17 + 40 + (doc.creditImpot ? 70 : 0) + (doc.passagesSuivants ? 30 : 0));
  w.y -= 2;
  for (const t of before) {
    w.text(t.label, totalsX, { size: 9.5 });
    w.text(t.value, COL.amount, { size: 9.5, color: INK, align: "right" });
    w.y -= 17;
  }
  w.rule({ from: totalsX, color: INK, thickness: 0.8, y: w.y + 5 });
  w.y -= 17;
  w.text(totalLabel, totalsX, { size: 10.5, bold: true, color: INK });
  w.text(formatEuros(doc.totalTtcCents), COL.amount, { size: 15, bold: true, color: brand, align: "right" });
  w.y -= 20;
  if (doc.creditImpot) {
    w.text("Crédit d'impôt estimé (50 %)", totalsX, { size: 9.5 });
    w.text(`- ${formatEuros(doc.creditImpot.creditCents)}`, COL.amount, { size: 9.5, color: INK, align: "right" });
    w.y -= 17;
    w.text("Reste à charge estimé", totalsX, { size: 10, bold: true, color: INK });
    w.text(formatEuros(doc.creditImpot.resteAChargeCents), COL.amount, { size: 11, bold: true, color: INK, align: "right" });
    w.y -= 16;
  }
  if (doc.mentionTva) {
    w.text(doc.mentionTva, RIGHT, { size: 8, color: MUTED, align: "right" });
    w.y -= 12;
  }
  if (doc.creditImpot?.mention) {
    w.y -= 2;
    w.paragraph(doc.creditImpot.mention, totalsX, RIGHT - totalsX, { size: 7.5, color: MUTED, leading: 10 });
  }
  if (doc.passagesSuivants?.mention) {
    w.y -= 2;
    w.paragraph(doc.passagesSuivants.mention, totalsX, RIGHT - totalsX, { size: 8, color: INK, leading: 11 });
  }

  // --- Conditions et bon pour accord, côte à côte ------------------------------------------------
  const signWidth = 200;
  const signX = RIGHT - signWidth;
  const condWidth = signX - 28 - MARGIN;
  const condLines = quoteConditions(doc).flatMap((c, i) => [
    ...(i > 0 ? [""] : []),
    ...wrapText(fonts.regular, c, 8.5, condWidth),
  ]);
  const condHeight = 17 + condLines.reduce((h, l) => h + (l ? 12 : 4), 0);
  // Intitulé, consigne, puis zone de signature (66 points) qui commence 26 points sous l'intitulé.
  const signHeight = 26 + 66;
  w.y -= 26;
  if (condHeight > 300) {
    // Conditions exceptionnellement longues : pleine largeur (sur plusieurs pages si besoin),
    // le bon pour accord vient après.
    w.ensure(40);
    w.label("Conditions", MARGIN);
    w.y -= 17;
    for (const c of quoteConditions(doc)) {
      w.paragraph(c, MARGIN, RIGHT - MARGIN, { size: 8.5, color: SLATE, leading: 12 });
      w.y -= 4;
    }
    w.y -= 20;
  }
  const sideBySide = condHeight <= 300;
  w.ensure(sideBySide ? Math.max(condHeight, signHeight) : signHeight);
  const top = w.y;
  if (sideBySide) {
    w.label("Conditions", MARGIN, { y: top });
    let yc = top - 17;
    for (const line of condLines) {
      if (line) w.text(line, MARGIN, { size: 8.5, color: line.includes(TO_COMPLETE) ? DANGER : SLATE, y: yc });
      yc -= line ? 12 : 4;
    }
  }
  w.label("Bon pour accord", signX, { y: top });
  w.text("Date, signature et mention « Bon pour accord »", signX, { size: 7.5, color: MUTED, y: top - 15 });
  w.page.drawRectangle({ x: signX, y: top - signHeight, width: signWidth, height: 66, color: SOFT });
  w.y = top - (sideBySide ? Math.max(condHeight, signHeight) : signHeight);

  // --- Pied de page sur chaque page --------------------------------------------------------------
  drawPageFooters(w, quoteLegalLines(s), `Devis ${doc.numero}`);

  return pdf.save();
}

/** Nom du fichier joint ou téléchargé. */
export function quotePdfFilename(doc: Pick<QuoteDocument, "numero">): string {
  return `devis-${doc.numero.replace(/[^A-Za-z0-9-]/g, "")}.pdf`;
}
