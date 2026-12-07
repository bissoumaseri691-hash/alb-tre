/**
 * Mise en page commune aux PDF de la société (devis, contrat d'entretien) : A4, marges, couleurs
 * de la charte, police standard Helvetica (jeu WinAnsi : un caractère inconnu est remplacé plutôt
 * que de faire échouer le rendu), logo vectoriel, retour à la ligne, en-tête et pied de page.
 * Champ obligatoire vide : « [à compléter] » en rouge.
 */
import { rgb, type PDFDocument, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import { BRAND, LOGO_MARK, LOGO_TONES } from "@/lib/brand/logo";

export const A4: [number, number] = [595.28, 841.89];
export const MARGIN = 50;
export const RIGHT = A4[0] - MARGIN;
export const TOP = A4[1] - 52;
/** Le contenu s'arrête au-dessus du pied de page (mentions d'identité). */
export const BOTTOM = 78;
export const FOOTER_BASE = 34;
export const TO_COMPLETE = "[à compléter]";

export const SLATE = rgb(0.27, 0.32, 0.37);
export const MUTED = rgb(0.47, 0.5, 0.54);
export const HAIRLINE = rgb(0.87, 0.85, 0.81);
export const SOFT = rgb(0.968, 0.957, 0.937);
export const DANGER = rgb(0.72, 0.11, 0.11);

export function hexToRgb(hex: string, fallback: RGB = rgb(0.11, 0.17, 0.23)): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return fallback;
  const n = Number.parseInt(m[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** Encre (textes, titres) et Veine (accent doré) de la charte. */
export const INK = hexToRgb(BRAND.ink);
export const VEIN = hexToRgb(BRAND.vein);

/** « 2026-12-05 » → « 05/12/2026 ». */
export function frenchDate(civil: string): string {
  const [y, m, d] = civil.split("-");
  return `${d}/${m}/${y}`;
}

export type Fonts = { regular: PDFFont; bold: PDFFont };

/** Texte encodable par la police standard (WinAnsi) : espaces insécables normalisés, le reste remplacé. */
export function safe(font: PDFFont, text: string): string {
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

/** Adresse sur deux lignes : la voie, puis le code postal et la commune (« …, 77000 Melun »). */
export function addressLines(address: string): string {
  return address.trim().replace(/,\s*(?=\d{5}\b)/, "\n");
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
    // « [à compléter] » reste d'un seul tenant (repérable, donc affiché en rouge).
    for (const word of paragraph.match(/\S*\[à compléter\]\S*|\S+/g) ?? []) {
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

/** Largeur d'un texte en capitales espacées (`tracking` points entre deux lettres). */
export function trackedWidth(font: PDFFont, text: string, size: number, tracking: number): number {
  const chars = [...text];
  return chars.reduce((sum, ch) => sum + font.widthOfTextAtSize(ch, size), 0) + tracking * Math.max(0, chars.length - 1);
}

/** Maison du logo (tracé vectoriel de la charte), coin haut gauche en (x, top), hauteur `height`. */
export function drawLogoMark(page: PDFPage, x: number, top: number, height: number): void {
  const scale = height / LOGO_MARK.height;
  const tone = LOGO_TONES.ink;
  const at = { x, y: top, scale };
  page.drawSvgPath(LOGO_MARK.roofLeft, { ...at, color: hexToRgb(tone.roofLeft) });
  page.drawSvgPath(LOGO_MARK.roofRight, { ...at, color: hexToRgb(tone.roofRight) });
  page.drawSvgPath(LOGO_MARK.body, { ...at, color: hexToRgb(tone.body) });
  page.drawSvgPath(LOGO_MARK.vein, { ...at, borderColor: VEIN, borderWidth: LOGO_MARK.veinWidth });
}

export type TextOptions = { size?: number; bold?: boolean; color?: RGB; align?: "left" | "right"; y?: number; tracking?: number };

export class Writer {
  page: PDFPage;
  y: number;
  readonly pages: PDFPage[] = [];

  constructor(
    private readonly pdf: PDFDocument,
    readonly fonts: Fonts,
    private readonly onNewPage: (w: Writer) => void,
  ) {
    this.page = this.addPage();
    this.y = TOP;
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
    this.y = TOP;
    this.onNewPage(this);
  }

  text(text: string, x: number, opts: TextOptions = {}): void {
    const size = opts.size ?? 9.5;
    const font = opts.bold ? this.fonts.bold : this.fonts.regular;
    const t = safe(font, text);
    const y = opts.y ?? this.y;
    const color = opts.color ?? SLATE;
    const tracking = opts.tracking ?? 0;
    if (!tracking) {
      const width = font.widthOfTextAtSize(t, size);
      this.page.drawText(t, { x: opts.align === "right" ? x - width : x, y, size, font, color });
      return;
    }
    // Capitales espacées : lettre par lettre (pdf-lib n'expose pas l'espacement des caractères).
    let cx = opts.align === "right" ? x - trackedWidth(font, t, size, tracking) : x;
    for (const ch of t) {
      this.page.drawText(ch, { x: cx, y, size, font, color });
      cx += font.widthOfTextAtSize(ch, size) + tracking;
    }
  }

  /** Petit intitulé de rubrique : capitales espacées, gris. */
  label(text: string, x: number, opts: { y?: number; align?: "left" | "right" } = {}): void {
    this.text(text.toLocaleUpperCase("fr-FR"), x, { size: 6.8, bold: true, color: MUTED, tracking: 1.1, ...opts });
  }

  paragraph(text: string, x: number, width: number, opts: { size?: number; bold?: boolean; color?: RGB; leading?: number } = {}): void {
    const size = opts.size ?? 9.5;
    const leading = opts.leading ?? size * 1.45;
    for (const line of wrapText(opts.bold ? this.fonts.bold : this.fonts.regular, text, size, width)) {
      this.ensure(leading);
      if (line) this.text(line, x, { size, bold: opts.bold, color: line.includes(TO_COMPLETE) ? DANGER : opts.color });
      this.y -= leading;
    }
  }

  rule(opts: { from?: number; to?: number; color?: RGB; thickness?: number; y?: number } = {}): void {
    const y = opts.y ?? this.y;
    this.page.drawLine({
      start: { x: opts.from ?? MARGIN, y },
      end: { x: opts.to ?? RIGHT, y },
      thickness: opts.thickness ?? 0.5,
      color: opts.color ?? HAIRLINE,
    });
  }
}

/**
 * En-tête de première page : logo et nom de la société à gauche, titre du document à droite
 * (capitales espacées, couleur de la société), puis filet ouvert par la « veine » dorée.
 */
export function drawDocumentHeader(w: Writer, opts: { companyName: string; title: string; titleColor: RGB; subtitle?: string }): void {
  const markHeight = 34;
  const markWidth = (markHeight * LOGO_MARK.width) / LOGO_MARK.height;
  drawLogoMark(w.page, MARGIN, TOP, markHeight);
  w.text(opts.companyName.toLocaleUpperCase("fr-FR"), MARGIN + markWidth + 12, { size: 15, bold: true, color: INK, tracking: 2.6, y: TOP - 22.5 });
  w.text(opts.title, RIGHT, { size: 21, color: opts.titleColor, tracking: 4, align: "right", y: TOP - 22.5 });
  if (opts.subtitle) w.text(opts.subtitle, RIGHT, { size: 8.5, color: MUTED, align: "right", y: TOP - 36 });
  w.y = TOP - markHeight - 20;
  w.rule();
  w.rule({ to: MARGIN + markWidth, color: VEIN, thickness: 1.6 });
  w.y -= 28;
}

/** Pied de chaque page : mentions d'identité à gauche, « {libellé} · n/total » à droite. */
export function drawPageFooters(w: Writer, legalLines: readonly string[], pageLabel: string): void {
  const { regular } = w.fonts;
  const legal = legalLines.flatMap((l) => wrapText(regular, l, 7, RIGHT - MARGIN - 110));
  const total = w.pages.length;
  w.pages.forEach((page, i) => {
    const firstY = FOOTER_BASE + (legal.length - 1) * 9.5;
    page.drawLine({ start: { x: MARGIN, y: firstY + 14 }, end: { x: RIGHT, y: firstY + 14 }, thickness: 0.5, color: HAIRLINE });
    legal.forEach((line, j) => {
      page.drawText(line, { x: MARGIN, y: firstY - j * 9.5, size: 7, font: regular, color: line.includes(TO_COMPLETE) ? DANGER : MUTED });
    });
    const pageInfo = safe(regular, `${pageLabel} · ${i + 1}/${total}`);
    const width = regular.widthOfTextAtSize(pageInfo, 7);
    page.drawText(pageInfo, { x: RIGHT - width, y: firstY, size: 7, font: regular, color: MUTED });
  });
}
