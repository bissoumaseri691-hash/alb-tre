/**
 * PDF du contrat d'entretien des vitres (A4), produit UNIQUEMENT à partir du contenu figé
 * (`contract.ts`). Même charte que le devis (`pdf-layout.ts`) : logo vectoriel, nom de la
 * société, titre à droite, filets fins, mentions d'identité en pied de chaque page.
 *
 * Ordre : référence et dates, parties (prestataire, client, lieu), bandeau récapitulatif
 * (formule, prix par passage, estimation sur 12 mois), articles numérotés, case de demande
 * expresse (particulier), signatures des deux parties, puis en annexe le formulaire type de
 * rétractation (particulier, art. R221-1 du Code de la consommation) sur une page à part.
 */
import { PDFDocument, StandardFonts } from "pdf-lib";
import { formatEuros } from "@/lib/pricing/money";
import { WITHDRAWAL_DAYS, type ContractDocument } from "./contract";
import {
  DANGER,
  HAIRLINE,
  INK,
  MARGIN,
  MUTED,
  RIGHT,
  SLATE,
  SOFT,
  TO_COMPLETE,
  TOP,
  VEIN,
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
import { quoteLegalLines } from "./pdf";

const ROW_LEADING = 13;
const ARTICLE_SIZE = 8.8;
const ARTICLE_LEADING = 12.6;
const ARTICLE_INDENT = 20;

/** Phrase de la case à cocher (particulier) : demande expresse d'un premier passage anticipé. */
export function earlyStartRequest(): string {
  return (
    `Je demande expressément que le premier passage ait lieu avant la fin du délai de rétractation de ${WITHDRAWAL_DAYS} jours. ` +
    "Si je me rétracte ensuite, je paierai la part de la prestation déjà réalisée."
  );
}

/** Lignes du formulaire type de rétractation (annexe, particulier), destinataire et contrat déjà remplis. */
export function withdrawalFormLines(doc: Pick<ContractDocument, "reference" | "societe">): { recipient: string; intro: string[] } {
  const s = doc.societe;
  const recipient = [s.raisonSociale.trim() || s.nom.trim(), s.adresse.trim() || TO_COMPLETE, s.email.trim()].filter(Boolean).join(", ");
  return {
    recipient,
    intro: [
      "(Veuillez compléter et renvoyer le présent formulaire uniquement si vous souhaitez vous rétracter du contrat.)",
      `À l'attention de ${recipient} :`,
      `Je/nous (*) vous notifie/notifions (*) par la présente ma/notre (*) rétractation du contrat pour la prestation de services ci-dessous : contrat d'entretien des vitres, réf. ${doc.reference}.`,
    ],
  };
}

/** PDF du contrat (octets). Mêmes données → même document. */
export async function renderContractPdf(doc: ContractDocument): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const issued = new Date(`${doc.dateEmission}T12:00:00Z`);
  pdf.setTitle(`Contrat d'entretien ${doc.reference}`);
  pdf.setAuthor(doc.societe.nom);
  pdf.setSubject(`Contrat d'entretien des vitres, formule ${doc.formule}`);
  pdf.setCreator(doc.societe.nom);
  pdf.setProducer(doc.societe.nom);
  pdf.setCreationDate(issued);
  pdf.setModificationDate(issued);
  pdf.setLanguage("fr-FR");

  const fonts: Fonts = { regular: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
  const brand = hexToRgb(doc.societe.couleur);
  const s = doc.societe;
  let continuation = `Contrat réf. ${doc.reference} (suite)`;
  const w = new Writer(pdf, fonts, (writer) => {
    drawLogoMark(writer.page, MARGIN, TOP, 18);
    writer.text(continuation, RIGHT, { size: 8, color: MUTED, align: "right", y: TOP - 12 });
    writer.y = TOP - 44;
  });

  // --- En-tête -----------------------------------------------------------------------------------
  drawDocumentHeader(w, { companyName: s.nom, title: "CONTRAT", titleColor: brand, subtitle: "d'entretien des vitres" });

  // --- Référence, date, formule -----------------------------------------------------------------
  const colWidth = (RIGHT - MARGIN) / 3;
  const colX = [MARGIN, MARGIN + colWidth, MARGIN + 2 * colWidth];
  const textWidth = colWidth - 18;
  w.label("Devis de référence", colX[0]);
  w.label("Établi le", colX[1]);
  w.label("Client", colX[2]);
  w.text(`N° ${doc.reference}`, colX[0], { size: 10, bold: true, color: INK, y: w.y - 15 });
  w.text(frenchDate(doc.dateEmission), colX[1], { size: 10, color: INK, y: w.y - 15 });
  w.text(doc.consommateur ? "Particulier" : "Professionnel", colX[2], { size: 10, color: INK, y: w.y - 15 });
  w.y -= 43;

  // --- Parties -----------------------------------------------------------------------------------
  type Cell = { text: string; bold?: boolean };
  const provider: Cell[] = [
    { text: s.raisonSociale.trim() || s.nom, bold: true },
    { text: addressLines(s.adresse) || TO_COMPLETE },
    ...(s.siret.trim() ? [{ text: `SIRET ${s.siret.trim()}` }] : []),
    ...(s.telephone.trim() ? [{ text: s.telephone.trim() }] : []),
    ...(s.email.trim() ? [{ text: s.email.trim() }] : []),
  ];
  const clientNames = [doc.client.societe, doc.client.nom].filter((l): l is string => Boolean(l && l.trim()));
  const client: Cell[] = [
    ...(clientNames.length > 0 ? clientNames.map((text, i) => ({ text, bold: i === 0 })) : [{ text: TO_COMPLETE }]),
    ...(doc.client.siret ? [{ text: `SIRET ${doc.client.siret}` }] : []),
  ];
  const place: Cell[] = [{ text: addressLines(doc.client.adresseIntervention ?? "") || TO_COMPLETE }];
  const columns: Array<[string, Cell[]]> = [
    ["Le prestataire", provider],
    ["Le client", client],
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
  w.y = blockBottom - 22;

  // --- Bandeau récapitulatif ---------------------------------------------------------------------
  const p = doc.prix;
  const ttc = p.tauxTvaBp === null ? "" : " TTC";
  const pad = 16;
  const bandCol = (RIGHT - MARGIN - 2 * pad) / 3;
  const bandX = [MARGIN + pad, MARGIN + pad + bandCol, MARGIN + pad + 2 * bandCol];
  const bandText = bandCol - 14;
  const summary: Array<{ label: string; value: string; sub: string[]; accent?: boolean }> = [
    { label: "Formule", value: doc.formule, sub: [doc.rythme] },
    {
      label: "Prix par passage",
      value: `${formatEuros(p.parPassage.ttcCents)}${ttc}`,
      sub: [
        ...(p.tauxTvaBp === null ? [] : [`soit ${formatEuros(p.parPassage.htCents)} HT`]),
        ...(p.premierPassage ? [`1er passage : ${formatEuros(p.premierPassage.ttcCents)}${ttc}`] : []),
      ],
      accent: true,
    },
    { label: "Estimation 12 mois", value: `${formatEuros(p.annuelTtcCents)}${ttc}`, sub: [`${doc.passagesParAn} passages`] },
  ];
  const subLines = summary.map((c) => c.sub.flatMap((t) => wrapText(fonts.regular, t, 8.3, bandText)));
  const bandHeight = 18 + 12 + 20 + Math.max(...subLines.map((l) => l.length)) * 11 + 12;
  w.ensure(bandHeight + 10);
  const bandTop = w.y + 6;
  w.page.drawRectangle({ x: MARGIN, y: bandTop - bandHeight, width: RIGHT - MARGIN, height: bandHeight, color: SOFT });
  w.page.drawRectangle({ x: MARGIN, y: bandTop - bandHeight, width: 2.2, height: bandHeight, color: VEIN });
  summary.forEach((cell, i) => {
    let y = bandTop - 18;
    w.label(cell.label, bandX[i], { y });
    y -= 20;
    w.text(cell.value, bandX[i], { size: 13.5, bold: true, color: cell.accent ? brand : INK, y });
    y -= 15;
    for (const line of subLines[i]) {
      w.text(line, bandX[i], { size: 8.3, color: SLATE, y });
      y -= 11;
    }
  });
  w.y = bandTop - bandHeight - 30;

  // --- Articles ------------------------------------------------------------------------------------
  const textX = MARGIN + ARTICLE_INDENT;
  const textWidth2 = RIGHT - textX;
  doc.articles.forEach((article, i) => {
    // Titre jamais seul en bas de page : au moins deux lignes de texte avec lui.
    w.ensure(16 + 2 * ARTICLE_LEADING);
    w.text(String(i + 1), MARGIN, { size: 10, bold: true, color: VEIN });
    w.text(article.titre, textX, { size: 10, bold: true, color: INK });
    w.y -= 15;
    for (const paragraph of article.texte.split("\n")) {
      const bullet = paragraph.startsWith("- ");
      const body = bullet ? paragraph.slice(2) : paragraph;
      const x = bullet ? textX + 10 : textX;
      const lines = wrapText(fonts.regular, body, ARTICLE_SIZE, textWidth2 - (bullet ? 10 : 0));
      lines.forEach((line, j) => {
        w.ensure(ARTICLE_LEADING);
        if (bullet && j === 0) w.text("•", textX + 1, { size: ARTICLE_SIZE, color: VEIN });
        if (line) w.text(line, x, { size: ARTICLE_SIZE, color: line.includes(TO_COMPLETE) ? DANGER : SLATE });
        w.y -= ARTICLE_LEADING;
      });
      w.y -= 2.5;
    }
    w.y -= 11;
  });

  // --- Demande expresse (particulier) --------------------------------------------------------------
  if (doc.consommateur) {
    const lines = wrapText(fonts.regular, earlyStartRequest(), 8.8, RIGHT - textX);
    w.ensure(lines.length * 12.6 + 20);
    w.y -= 2;
    w.page.drawRectangle({ x: MARGIN + 1, y: w.y - 2.5, width: 10, height: 10, borderColor: INK, borderWidth: 0.9 });
    for (const line of lines) {
      w.text(line, textX, { size: 8.8, color: INK });
      w.y -= 12.6;
    }
    w.y -= 10;
  }

  // --- Signatures ----------------------------------------------------------------------------------
  const gap = 24;
  const boxWidth = (RIGHT - MARGIN - gap) / 2;
  const boxHeight = 72;
  w.ensure(26 + 30 + boxHeight + 6);
  w.y -= 4;
  w.text("Fait en deux exemplaires, à ............................................, le ......../......../............", MARGIN, { size: 8.8, color: SLATE });
  w.y -= 26;
  const signTop = w.y;
  const signers: Array<{ label: string; hint: string }> = [
    { label: "Le client", hint: "Date et signature, précédées de « Lu et approuvé »" },
    { label: "Le prestataire", hint: `Pour ${s.raisonSociale.trim() || s.nom}` },
  ];
  signers.forEach((signer, i) => {
    const x = MARGIN + i * (boxWidth + gap);
    w.label(signer.label, x, { y: signTop });
    w.text(signer.hint, x, { size: 7.5, color: MUTED, y: signTop - 14 });
    w.page.drawRectangle({ x, y: signTop - 24 - boxHeight, width: boxWidth, height: boxHeight, color: SOFT });
  });
  w.y = signTop - 24 - boxHeight - 10;

  // --- Annexe : formulaire de rétractation (particulier), page à part --------------------------------
  if (doc.consommateur) {
    continuation = `Contrat réf. ${doc.reference} · Annexe`;
    w.ensure(Number.POSITIVE_INFINITY);
    w.label("Annexe", MARGIN);
    w.y -= 22;
    w.text("Formulaire de rétractation", MARGIN, { size: 16, bold: true, color: INK });
    w.y -= 10;
    w.rule({ to: MARGIN + 60, color: VEIN, thickness: 1.6 });
    w.y -= 22;
    w.paragraph(
      `Délai : ${WITHDRAWAL_DAYS} jours à compter de la signature du contrat. Vous pouvez aussi vous rétracter par toute déclaration dénuée d'ambiguïté, par email ou par courrier.`,
      MARGIN,
      RIGHT - MARGIN,
      { size: 8.5, color: MUTED, leading: 12 },
    );
    w.y -= 16;
    const form = withdrawalFormLines(doc);
    for (const line of form.intro) {
      w.paragraph(line, MARGIN, RIGHT - MARGIN, { size: 9.5, color: INK, leading: 14 });
      w.y -= 8;
    }
    w.y -= 8;
    const fields = [
      "Commandé le (*) / conclu le (*)",
      "Nom du (des) consommateur(s)",
      "Adresse du (des) consommateur(s)",
      "",
      "Signature du (des) consommateur(s), uniquement en cas d'envoi du présent formulaire sur papier",
      "Date",
    ];
    for (const field of fields) {
      w.ensure(34);
      if (field) w.text(field, MARGIN, { size: 8.5, color: SLATE });
      w.y -= 22;
      w.rule({ color: HAIRLINE, thickness: 0.7 });
      w.y -= 12;
    }
    w.y -= 6;
    w.text("(*) Rayez la mention inutile.", MARGIN, { size: 8, color: MUTED });
  }

  drawPageFooters(w, quoteLegalLines(s), `Contrat réf. ${doc.reference}`);
  return pdf.save();
}
