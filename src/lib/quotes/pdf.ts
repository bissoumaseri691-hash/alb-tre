/**
 * PDF d'un devis numéroté (A4), produit UNIQUEMENT à partir du contenu figé (`document.ts`).
 * Bibliothèque `pdf-lib` (JavaScript pur, compatible avec les fonctions Vercel), polices standard
 * Helvetica : un caractère hors du jeu WinAnsi est remplacé plutôt que de faire échouer le rendu.
 * Champ obligatoire vide : « [à compléter] » bien visible (comme les mentions légales du site).
 * L'assurance RC Pro n'est pas obligatoire pour le lavage de vitres : sans assurance renseignée, la
 * ligne est omise (rien de faux ni de rouge sur le devis du client).
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import { formatEuros, formatPercent } from "@/lib/pricing/money";
import type { QuoteDocument } from "./document";

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 50;
const RIGHT = A4[0] - MARGIN;
const BOTTOM = 70;
const TO_COMPLETE = "[à compléter]";

const INK = rgb(0.11, 0.17, 0.23); // #1C2B3A
const SLATE = rgb(0.24, 0.29, 0.34);
const MUTED = rgb(0.42, 0.46, 0.5);
const LINE = rgb(0.86, 0.84, 0.8);
const SOFT = rgb(0.96, 0.94, 0.91);
const DANGER = rgb(0.72, 0.11, 0.11);

function hexToRgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return INK;
  const n = Number.parseInt(m[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** « 2026-12-05 » → « 05/12/2026 ». */
export function frenchDate(civil: string): string {
  const [y, m, d] = civil.split("-");
  return `${d}/${m}/${y}`;
}

type Fonts = { regular: PDFFont; bold: PDFFont };

/** Texte encodable par la police standard (WinAnsi) : espaces insécables normalisés, le reste remplacé. */
function safe(font: PDFFont, text: string): string {
  const normalized = text.replace(/[    ]/g, " ").replace(/\t/g, " ");
  let out = "";
  for (const ch of normalized) {
    if (ch === "\n" || ch === "\r") {
      out += ch;
      continue;
    }
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      out += ch === "≥" ? ">=" : ch === "≤" ? "<=" : "?";
    }
  }
  return out;
}

/** Découpe un texte en lignes tenant dans `width` (paragraphes séparés par des sauts de ligne). */
export function wrapText(font: PDFFont, text: string, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of safe(font, text).split(/\r?\n/)) {
    if (!paragraph.trim()) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) {
        current = candidate;
        continue;
      }
      if (current) lines.push(current);
      // Mot plus long que la ligne : coupé.
      let rest = word;
      while (font.widthOfTextAtSize(rest, size) > width && rest.length > 1) {
        let cut = rest.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut -= 1;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      current = rest;
    }
    if (current) lines.push(current);
  }
  return lines;
}

class Writer {
  page: PDFPage;
  y: number;
  readonly pages: PDFPage[] = [];

  constructor(
    private readonly pdf: PDFDocument,
    readonly fonts: Fonts,
    private readonly onNewPage: (w: Writer) => void,
  ) {
    this.page = this.addPage();
    this.y = A4[1] - MARGIN;
  }

  private addPage(): PDFPage {
    const page = this.pdf.addPage(A4);
    this.pages.push(page);
    return page;
  }

  /** Nouvelle page si la place manque. */
  ensure(height: number): void {
    if (this.y - height >= BOTTOM) return;
    this.page = this.addPage();
    this.y = A4[1] - MARGIN;
    this.onNewPage(this);
  }

  text(text: string, x: number, opts: { size?: number; bold?: boolean; color?: RGB; align?: "left" | "right"; y?: number } = {}): void {
    const size = opts.size ?? 9.5;
    const font = opts.bold ? this.fonts.bold : this.fonts.regular;
    const t = safe(font, text);
    const width = font.widthOfTextAtSize(t, size);
    this.page.drawText(t, { x: opts.align === "right" ? x - width : x, y: opts.y ?? this.y, size, font, color: opts.color ?? SLATE });
  }

  paragraph(text: string, x: number, width: number, opts: { size?: number; bold?: boolean; color?: RGB; leading?: number } = {}): void {
    const size = opts.size ?? 9.5;
    const leading = opts.leading ?? size * 1.4;
    for (const line of wrapText(opts.bold ? this.fonts.bold : this.fonts.regular, text, size, width)) {
      this.ensure(leading);
      if (line) this.text(line, x, { size, bold: opts.bold, color: opts.color });
      this.y -= leading;
    }
  }

  rule(color: RGB = LINE, thickness = 0.8): void {
    this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: RIGHT, y: this.y }, thickness, color });
  }
}

const COL = { label: MARGIN + 8, qty: 372, unit: 455, amount: RIGHT - 8 };
const LABEL_WIDTH = 300;

function tableHeader(w: Writer, brand: RGB): void {
  w.ensure(26);
  w.page.drawRectangle({ x: MARGIN, y: w.y - 8, width: RIGHT - MARGIN, height: 22, color: brand });
  const white = rgb(1, 1, 1);
  w.text("Désignation", COL.label, { bold: true, size: 9, color: white });
  w.text("Qté", COL.qty, { bold: true, size: 9, color: white, align: "right" });
  w.text("P.U. HT", COL.unit, { bold: true, size: 9, color: white, align: "right" });
  w.text("Montant HT", COL.amount, { bold: true, size: 9, color: white, align: "right" });
  w.y -= 26;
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
  let inTable = false;
  const w = new Writer(pdf, fonts, (writer) => {
    if (inTable) tableHeader(writer, brand);
  });
  const s = doc.societe;
  const orTodo = (v: string | null | undefined) => (v && v.trim() ? v.trim() : TO_COMPLETE);

  // --- En-tête : société à gauche, devis à droite ----------------------------------------------
  const top = w.y;
  w.text(s.nom, MARGIN, { size: 20, bold: true, color: brand, y: top - 6 });
  const identity = [
    [s.raisonSociale, s.formeJuridique].filter(Boolean).join(" – "),
    orTodo(s.adresse),
    [s.telephone && `Tél. ${s.telephone}`, s.email].filter(Boolean).join(" · "),
    `SIRET ${orTodo(s.siret)}${s.rcs ? ` · ${s.rcs}` : ""}`,
    s.siteWeb,
  ].filter((l): l is string => Boolean(l && l.trim()));
  let yLeft = top - 26;
  for (const line of identity) {
    for (const part of wrapText(fonts.regular, line, 8.5, 260)) {
      w.text(part, MARGIN, { size: 8.5, y: yLeft, color: part.includes(TO_COMPLETE) ? DANGER : MUTED });
      yLeft -= 11.5;
    }
  }
  w.text("DEVIS", RIGHT, { size: 22, bold: true, color: brand, align: "right", y: top - 6 });
  w.text(`N° ${doc.numero}`, RIGHT, { size: 10.5, bold: true, color: INK, align: "right", y: top - 26 });
  w.text(`Date : ${frenchDate(doc.dateEmission)}`, RIGHT, { size: 9, align: "right", y: top - 40 });
  w.text(`Valable jusqu'au : ${frenchDate(doc.dateValidite)}`, RIGHT, { size: 9, align: "right", y: top - 52 });
  w.y = Math.min(yLeft, top - 64) - 14;

  // --- Client et lieu d'intervention -------------------------------------------------------------
  const boxTop = w.y;
  const boxWidth = (RIGHT - MARGIN - 12) / 2;
  const clientLines = [doc.client.societe, doc.client.nom, doc.client.siret ? `SIRET ${doc.client.siret}` : null].filter((l): l is string => Boolean(l));
  const placeLines = wrapText(fonts.regular, doc.client.adresseIntervention ?? TO_COMPLETE, 9.5, boxWidth - 20);
  const boxHeight = 30 + Math.max(clientLines.length, placeLines.length) * 13;
  w.page.drawRectangle({ x: MARGIN, y: boxTop - boxHeight, width: boxWidth, height: boxHeight, color: SOFT });
  w.page.drawRectangle({ x: MARGIN + boxWidth + 12, y: boxTop - boxHeight, width: boxWidth, height: boxHeight, color: SOFT });
  w.text("CLIENT", MARGIN + 10, { size: 7.5, bold: true, color: MUTED, y: boxTop - 14 });
  w.text("LIEU D'INTERVENTION", MARGIN + boxWidth + 22, { size: 7.5, bold: true, color: MUTED, y: boxTop - 14 });
  clientLines.forEach((line, i) => w.text(line, MARGIN + 10, { size: 9.5, bold: i === 0, color: INK, y: boxTop - 29 - i * 13 }));
  placeLines.forEach((line, i) =>
    w.text(line, MARGIN + boxWidth + 22, { size: 9.5, color: line.includes(TO_COMPLETE) ? DANGER : INK, y: boxTop - 29 - i * 13 }),
  );
  w.y = boxTop - boxHeight - 22;

  // --- Objet et descriptif ---------------------------------------------------------------------
  w.text(`Objet : ${doc.prestation}`, MARGIN, { size: 11, bold: true, color: INK });
  w.y -= 16;
  if (doc.descriptif) {
    w.paragraph(doc.descriptif, MARGIN, RIGHT - MARGIN, { size: 9.5 });
    w.y -= 6;
  }

  // --- Lignes ------------------------------------------------------------------------------------
  w.y -= 4;
  inTable = true;
  tableHeader(w, brand);
  for (const line of doc.lignes) {
    const labelLines = wrapText(fonts.regular, line.libelle, 9.5, LABEL_WIDTH);
    const height = Math.max(1, labelLines.length) * 12.5 + 8;
    w.ensure(height);
    const rowTop = w.y;
    labelLines.forEach((l, i) => w.text(l, COL.label, { size: 9.5, color: INK, y: rowTop - i * 12.5 }));
    w.text(quantityText(line.quantite), COL.qty, { size: 9.5, align: "right", y: rowTop });
    if (line.prixUnitaireCents !== null) w.text(formatEuros(line.prixUnitaireCents), COL.unit, { size: 9.5, align: "right", y: rowTop });
    w.text(formatEuros(line.montantCents), COL.amount, { size: 9.5, color: INK, align: "right", y: rowTop });
    w.y = rowTop - height + 8;
    w.y -= 4;
    w.rule();
    w.y -= 12;
  }
  inTable = false;

  // --- Totaux ------------------------------------------------------------------------------------
  const totals: Array<{ label: string; value: string; strong?: boolean }> = [{ label: "Total HT", value: formatEuros(doc.totalHtCents) }];
  if (doc.tauxTvaBp !== null) totals.push({ label: `TVA (${formatPercent(doc.tauxTvaBp)})`, value: formatEuros(doc.tvaCents) });
  totals.push({ label: doc.tauxTvaBp === null ? "Total à payer" : "Total TTC", value: formatEuros(doc.totalTtcCents), strong: true });
  if (doc.creditImpot) {
    totals.push({ label: "Crédit d'impôt estimé (50 %)", value: `- ${formatEuros(doc.creditImpot.creditCents)}` });
    totals.push({ label: "Reste à charge estimé", value: formatEuros(doc.creditImpot.resteAChargeCents), strong: true });
  }
  w.ensure(totals.length * 18 + 30);
  w.y -= 2;
  for (const t of totals) {
    if (t.strong) {
      w.page.drawRectangle({ x: 330, y: w.y - 6, width: RIGHT - 330, height: 19, color: SOFT });
    }
    w.text(t.label, 340, { size: t.strong ? 10.5 : 9.5, bold: t.strong, color: t.strong ? brand : SLATE });
    w.text(t.value, COL.amount, { size: t.strong ? 10.5 : 9.5, bold: t.strong, color: INK, align: "right" });
    w.y -= 18;
  }
  if (doc.mentionTva) {
    w.text(doc.mentionTva, RIGHT, { size: 8.5, color: MUTED, align: "right" });
    w.y -= 14;
  }
  if (doc.creditImpot?.mention) {
    w.y -= 2;
    for (const line of wrapText(fonts.regular, doc.creditImpot.mention, 8, RIGHT - 330)) {
      w.text(line, 330, { size: 8, color: MUTED });
      w.y -= 10.5;
    }
  }

  // --- Conditions --------------------------------------------------------------------------------
  w.y -= 14;
  w.ensure(110);
  w.text("Conditions", MARGIN, { size: 10.5, bold: true, color: INK });
  w.y -= 15;
  for (const c of quoteConditions(doc)) {
    for (const line of wrapText(fonts.regular, c, 9, RIGHT - MARGIN)) {
      w.ensure(13);
      w.text(line, MARGIN, { size: 9, color: line.includes(TO_COMPLETE) ? DANGER : SLATE });
      w.y -= 13;
    }
  }

  // --- Bon pour accord ---------------------------------------------------------------------------
  w.y -= 12;
  w.ensure(92);
  const signWidth = 240;
  w.page.drawRectangle({ x: RIGHT - signWidth, y: w.y - 74, width: signWidth, height: 80, borderColor: LINE, borderWidth: 1 });
  w.text("Bon pour accord", RIGHT - signWidth + 10, { size: 9.5, bold: true, color: INK, y: w.y - 10 });
  w.text("Date, signature et mention « Bon pour accord »", RIGHT - signWidth + 10, { size: 8, color: MUTED, y: w.y - 23 });
  w.y -= 84;

  // --- Pied de page sur chaque page --------------------------------------------------------------
  const total = w.pages.length;
  w.pages.forEach((page, i) => {
    const footer = safe(fonts.regular, `${s.nom} · SIRET ${orTodo(s.siret)} · Devis ${doc.numero} · page ${i + 1}/${total}`);
    const size = 7.5;
    const width = fonts.regular.widthOfTextAtSize(footer, size);
    page.drawLine({ start: { x: MARGIN, y: 44 }, end: { x: RIGHT, y: 44 }, thickness: 0.6, color: LINE });
    page.drawText(footer, { x: (A4[0] - width) / 2, y: 32, size, font: fonts.regular, color: MUTED });
  });

  return pdf.save();
}

/** Nom du fichier joint ou téléchargé. */
export function quotePdfFilename(doc: Pick<QuoteDocument, "numero">): string {
  return `devis-${doc.numero.replace(/[^A-Za-z0-9-]/g, "")}.pdf`;
}
