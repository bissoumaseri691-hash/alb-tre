import { BRAND } from "@/lib/brand/logo";
import { stripAiDisclosure } from "./disclosure";

/**
 * Mise en page HTML des emails, tirée du texte du message (seule version validée et stockée) :
 * le HTML dit exactement ce que dit le texte, rien de plus, et le texte reste joint (multipart).
 *
 * Deux mises en page (demande du dirigeant du 13 décembre 2026 : « propre, professionnel, clair,
 * épuré », « le client comprend direct qui on est ») :
 * - `vitrine` (emails aux clients, qui ont demandé à être recontactés) : logo en tête, photo de
 *   l'équipe en intervention, titre, texte, bouton, signature. Structure des emails de marque
 *   (une photo, un titre, une action), en texte réel : lisible images bloquées ;
 * - `lettre` (prospection) : un email de personne à personne, texte simple, signature soignée et
 *   logo sous la signature. Un premier email à un inconnu qui ressemble à une newsletter part en
 *   onglet Promotions ou en indésirables et reçoit moins de réponses.
 *
 * Images hébergées sur le site (`email-assets.ts`), avec texte alternatif et dimensions.
 * Tableaux et styles en ligne, comme l'exigent les messageries. Tout le texte est échappé ;
 * seules les adresses http(s) deviennent des liens.
 */

/** Séparateur de signature (RFC 3676) posé par `buildEmailFooter` avant le pied de page. */
export const SIGNATURE_DELIMITER = "\n-- \n";

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
const SERIF = "Georgia,'Times New Roman',serif";
/** Gris du pied de page (contraste AA sur blanc). */
const MUTED = "#5E6873";
const HAIRLINE = "#E7E2D8";
/** Largeur utile du contenu (600 - 2 × 24). */
export const EMAIL_CONTENT_WIDTH = 552;

export type EmailImage = { src: string; width: number; height: number; alt: string };

export type EmailLayout = "lettre" | "vitrine";

export type EmailHtmlInput = {
  subject: string;
  /** Texte définitif du message (corps, signature, pied de page). */
  content: string;
  companyName: string;
  /** Couleur des titres, du texte et des boutons (Réglages > Société). Encre par défaut. */
  inkColor?: string;
  /** `vitrine` par défaut. */
  layout?: EmailLayout;
  /** Logo : en tête (vitrine) ou sous la signature (lettre). */
  logo?: EmailImage;
  /** Photo d'en-tête (vitrine seulement). */
  hero?: EmailImage;
};

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const URL_RE = /https?:\/\/[^\s<>"']+/g;
const LONE_URL_RE = /^https?:\/\/[^\s<>"']+$/;
const PHONE_RE = /(?<![\d+])(?:\+33[  ]?|0)[1-9](?:[  ]\d{2}){4}(?!\d)/g;

/** Adresse lisible : sans protocole, sans « www. », sans barre finale. */
function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/$/, "");
}

/** Libellé des liens connus (jetons de plusieurs centaines de caractères), sinon null. */
function knownLabel(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const path = parsed.pathname;
  if (path.startsWith("/desinscription")) return "se désinscrire";
  if (path.startsWith("/confidentialite")) return "politique de confidentialité";
  if (path.startsWith("/completer")) return "compléter ma demande";
  if (/(^|\.)g\.page$/.test(parsed.hostname) || /(^|\.)google\.[a-z.]+$/.test(parsed.hostname)) return "laisser un avis sur Google";
  return null;
}

function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase("fr-FR") + text.slice(1);
}

/** Ponctuation de fin de phrase collée à une adresse : laissée hors du lien. */
function trimUrl(raw: string): string {
  return raw.replace(/[.,;:!?)]+$/, "");
}

function anchor(url: string, label: string, color: string, underline = true): string {
  return `<a href="${escapeHtml(url)}" style="color:${color};text-decoration:${underline ? "underline" : "none"};">${escapeHtml(label)}</a>`;
}

/** Texte échappé dont les adresses http(s) deviennent des liens. */
function linkify(text: string, color: string): string {
  let out = "";
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const url = trimUrl(m[0]);
    const start = m.index ?? 0;
    out += escapeHtml(text.slice(last, start));
    out += anchor(url, knownLabel(url) ?? displayUrl(url), color);
    last = start + url.length;
  }
  return out + escapeHtml(text.slice(last));
}

/**
 * Typographie française à l'écran : numéros (« 07 50 88 45 91 ») jamais coupés en fin de ligne,
 * espaces insécables dans les guillemets et devant « : ; ! ? » (un guillemet ne reste plus seul
 * en bout de ligne).
 */
function frenchSpacing(text: string): string {
  return keepPhonesTogether(text)
    .replace(/« /g, "« ")
    .replace(/ »/g, " »")
    .replace(/ ([:;!?])(?=\s|$)/gm, " $1");
}

function keepPhonesTogether(text: string): string {
  return text.replace(PHONE_RE, (phone) => phone.replace(/ /g, " "));
}

/** Lien d'appel d'un numéro français : « 07 50 88 45 91 » → « tel:+33750884591 ». */
function telHref(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, "");
  return `tel:${digits.startsWith("0") ? `+33${digits.slice(1)}` : digits}`;
}

function paragraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function isSafeColor(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value.trim());
}

function img(image: EmailImage, displayWidth: number, extraStyle = ""): string {
  const height = Math.round((image.height * displayWidth) / image.width);
  return (
    `<img src="${escapeHtml(image.src)}" width="${displayWidth}" height="${height}" alt="${escapeHtml(image.alt)}" ` +
    `style="display:block;width:100%;max-width:${displayWidth}px;height:auto;border:0;outline:none;text-decoration:none;` +
    `font-family:${SERIF};font-size:20px;color:${MUTED};${extraStyle}">`
  );
}

export function renderEmailHtml(input: EmailHtmlInput): string {
  const layout: EmailLayout = input.layout ?? "vitrine";
  const ink = input.inkColor && isSafeColor(input.inkColor) ? input.inkColor.trim() : BRAND.ink;
  const text = frenchSpacing(input.content.replace(/\r\n?/g, "\n"));
  // Le pied de page est ajouté en dernier : on coupe au dernier séparateur.
  const cut = text.lastIndexOf(SIGNATURE_DELIMITER);
  const body = cut === -1 ? text : text.slice(0, cut);
  const footer = cut === -1 ? "" : text.slice(cut + SIGNATURE_DELIMITER.length);

  // La mention « Assistant automatique » n'est plus jamais écrite (disclosure.ts).
  const blocks = paragraphs(stripAiDisclosure(body.trim()));
  // Signature : dernier bloc, juste après la formule de politesse (« Bien cordialement, »).
  const signatureIndex = blocks.length >= 2 && /,\s*$/.test(blocks[blocks.length - 2]) ? blocks.length - 1 : -1;

  const size = layout === "lettre" ? "font-size:15px;line-height:24px;" : "font-size:16px;line-height:26px;";
  const para = (html: string, margin: string) =>
    `<p style="margin:${margin};font-family:${FONT};${size}color:${ink};">${html}</p>`;
  const button = (url: string, label: string) =>
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 22px;"><tr>` +
    `<td style="border-radius:8px;background-color:${ink};">` +
    `<a href="${escapeHtml(url)}" style="display:inline-block;padding:13px 26px;font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:8px;">${escapeHtml(capitalize(label))}</a>` +
    `</td></tr></table>`;

  const signatureHtml = (block: string) => {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    const rows = lines.map((line, i) => {
      let html: string;
      if (LONE_URL_RE.test(line)) html = anchor(line, displayUrl(line), ink, false);
      else if (new RegExp(`^${PHONE_RE.source}$`).test(line)) html = anchor(telHref(line), line, ink, false);
      else html = linkify(line, ink);
      return i === 0
        ? `<div style="font-family:${FONT};font-size:15px;line-height:22px;font-weight:600;color:${ink};">${html}</div>`
        : `<div style="font-family:${FONT};font-size:14px;line-height:21px;color:${BRAND.slate};">${html}</div>`;
    });
    const logo = layout === "lettre" && input.logo ? `<div style="padding-top:14px;">${img(input.logo, 180)}</div>` : "";
    return `<div style="margin:0;">${rows.join("\n")}${logo}</div>`;
  };

  // Une adresse connue seule sur sa ligne (formulaire, avis) devient un bouton ; le reste, des paragraphes.
  const bodyParts: string[] = [];
  blocks.forEach((block, i) => {
    if (i === signatureIndex) {
      bodyParts.push(signatureHtml(block));
      return;
    }
    const margin = i === blocks.length - 1 ? "0" : "0 0 18px";
    let lines: string[] = [];
    const flush = (m: string) => {
      if (lines.length > 0) bodyParts.push(para(lines.map((l) => linkify(l, ink)).join("<br>"), m));
      lines = [];
    };
    for (const line of block.split("\n")) {
      const trimmed = line.trim();
      const label = LONE_URL_RE.test(trimmed) ? knownLabel(trimmed) : null;
      if (label) {
        flush("0 0 14px");
        bodyParts.push(button(trimmed, label));
      } else {
        lines.push(line);
      }
    }
    flush(margin);
  });

  const footerHtml = footer
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      // « Libellé : adresse » : le libellé porte le lien quand il le décrit déjà,
      // sinon « Libellé : se désinscrire ».
      const m = line.match(/^(.*?)\s*:\s*(https?:\/\/\S+)$/);
      let html: string;
      if (m) {
        const url = trimUrl(m[2]);
        const label = knownLabel(url) ?? displayUrl(url);
        html = m[1].toLocaleLowerCase("fr-FR").includes(label.toLocaleLowerCase("fr-FR"))
          ? anchor(url, m[1], MUTED)
          : `${escapeHtml(m[1])} : ${anchor(url, label, MUTED)}`;
      } else {
        html = linkify(line, MUTED);
      }
      return `<p style="margin:0 0 8px;font-family:${FONT};font-size:12px;line-height:18px;color:${MUTED};">${html}</p>`;
    })
    .join("\n");

  const rows: string[] = [];
  if (layout === "vitrine") {
    if (input.logo) rows.push(`<tr><td class="pad" style="padding:28px 24px 22px;">${img(input.logo, 190, "width:auto;")}</td></tr>`);
    else rows.push(`<tr><td class="pad" style="padding:28px 24px 22px;font-family:${SERIF};font-size:26px;line-height:32px;color:${ink};">${escapeHtml(input.companyName)}</td></tr>`);
    if (input.hero) rows.push(`<tr><td class="pad" style="padding:0 24px;">${img(input.hero, EMAIL_CONTENT_WIDTH, "border-radius:12px;")}</td></tr>`);
    // Titre : l'objet du message, sans le nom de la société qui le termine souvent.
    const headline = input.subject.replace(/\s*[–—-]\s*[^–—-]+$/, (tail) => (tail.includes(input.companyName) ? "" : tail)).trim();
    rows.push(
      `<tr><td class="pad" style="padding:30px 24px 0;">\n` +
        `<h1 style="margin:0 0 18px;font-family:${SERIF};font-size:28px;line-height:34px;font-weight:700;color:${ink};">${escapeHtml(headline)}</h1>\n` +
        `${bodyParts.join("\n")}\n</td></tr>`,
    );
  } else {
    rows.push(`<tr><td class="pad" style="padding:28px 24px 0;">\n${bodyParts.join("\n")}\n</td></tr>`);
  }
  if (footerHtml) {
    rows.push(
      `<tr><td class="pad" style="padding:32px 24px 28px;">` +
        `<div style="height:1px;line-height:1px;font-size:0;background-color:${HAIRLINE};margin:0 0 20px;">&nbsp;</div>\n${footerHtml}\n</td></tr>`,
    );
  }

  // Aperçu dans la liste des messages (vitrine) : la première vraie phrase, sans adresse. Une
  // lettre n'en a pas : la messagerie montre son début, comme pour un email écrit à la main.
  const preheaderSource = blocks.find((b) => b.replace(URL_RE, "").trim().length > 30) ?? "";
  const preheader = preheaderSource.replace(URL_RE, "").replace(/\s+/g, " ").trim().slice(0, 140);
  const preheaderHtml =
    layout === "vitrine" && preheader
      ? `<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(preheader)}${"&nbsp;&zwnj;".repeat(40)}</div>\n`
      : "";

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(input.subject)}</title>
<style>
@media only screen and (max-width: 620px) {
  .pad { padding-left: 16px !important; padding-right: 16px !important; }
}
</style>
</head>
<body style="margin:0;padding:0;background-color:#FFFFFF;">
${preheaderHtml}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#FFFFFF;">
<tr><td align="${layout === "vitrine" ? "center" : "left"}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
${rows.join("\n")}
</table>
</td></tr>
</table>
</body>
</html>`;
}
