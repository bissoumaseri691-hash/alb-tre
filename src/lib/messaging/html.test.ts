import { describe, expect, it } from "vitest";
import { BRAND } from "@/lib/brand/logo";
import { emailAssets } from "./email-assets";
import { renderEmailHtml, type EmailHtmlInput } from "./html";

const APP = "https://site.exemple.fr";
const UNSUB = `${APP}/desinscription?t=${"a".repeat(300)}`;
const ASSETS = emailAssets(APP, "Albâtre");

const FOOTER = [
  "",
  "",
  "-- ",
  "Albâtre – 77000 Melun – SIRET 123 456 789 00012",
  "Vous recevez ce message dans le cadre de votre activité professionnelle.",
  `Vos droits et notre politique de confidentialité : ${APP}/confidentialite`,
  `Pour ne plus recevoir de messages d'Albâtre : ${UNSUB}`,
].join("\n");

const PROSPECTION = [
  "Bonjour,",
  "",
  "Votre cabinet gère plusieurs copropriétés près de chez nous, dont « Les Tilleuls ».",
  "",
  "Nous lavons les vitres des parties communes dans le secteur.",
  "",
  "Bien cordialement,",
  "",
  "Camille Martin",
  "Albâtre",
  "07 50 88 45 91",
  "https://albatre-nettoyage.fr",
].join("\n") + FOOTER;

const CLIENT = [
  "Assistant automatique de Albâtre : bonjour Marie,",
  "",
  "Merci pour votre demande. Pour la préparer, il nous manque quelques informations.",
  "Vous pouvez les compléter ici :",
  `${APP}/completer/jeton-123`,
  "",
  "Merci, et bien cordialement,",
  "L'équipe Albâtre",
].join("\n") + FOOTER;

function render(over: Partial<EmailHtmlInput> = {}) {
  return renderEmailHtml({
    subject: "Vitres des parties communes",
    content: PROSPECTION,
    companyName: "Albâtre",
    layout: "lettre",
    logo: ASSETS.logo,
    ...over,
  });
}

function client(over: Partial<EmailHtmlInput> = {}) {
  return renderEmailHtml({
    subject: "Quelques précisions pour votre demande – Albâtre",
    content: CLIENT,
    companyName: "Albâtre",
    layout: "vitrine",
    logo: ASSETS.logo,
    hero: ASSETS.equipe,
    ...over,
  });
}

/** Texte visible, balises retirées (hors bloc d'aperçu caché). */
function visibleText(html: string): string {
  return html
    .replace(/<head>[\s\S]*<\/head>/, "")
    .replace(/<div style="display:none[^>]*>[\s\S]*?<\/div>/, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&zwnj;| /g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

describe("emails : lettre de prospection", () => {
  it("garde tout le texte, sans titre ni photo, logo sous la signature", () => {
    const html = render();
    const text = visibleText(html);
    expect(text).toContain("Bonjour,");
    expect(text).toContain("dont « Les Tilleuls ».");
    expect(text).toContain("Camille Martin");
    expect(text).toContain("SIRET 123 456 789 00012");
    expect(html).not.toContain("<h1");
    expect(html).not.toContain(ASSETS.equipe.src);
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html.indexOf("Camille Martin")).toBeLessThan(html.indexOf(ASSETS.logo.src));
    expect(html).toContain(`alt="Albâtre"`);
    // Pas d'aperçu caché : la messagerie montre le début de l'email, comme un email écrit à la main.
    expect(html).not.toContain("display:none");
  });

  it("signature soignée : nom en gras, numéro cliquable, site sans protocole", () => {
    const html = render();
    expect(html).toMatch(/font-weight:600;[^"]*">Camille Martin<\/div>/);
    expect(html).toContain('href="tel:+33750884591"');
    expect(html).toMatch(/href="https:\/\/albatre-nettoyage\.fr"[^>]*>albatre-nettoyage\.fr<\/a>/);
  });

  it("les longues adresses du pied de page deviennent des liens courts et lisibles", () => {
    const html = render();
    expect(html).toContain(`<a href="${UNSUB}"`);
    expect(html).toMatch(/>se désinscrire<\/a>/);
    expect(html).toMatch(/>Vos droits et notre politique de confidentialité<\/a>/);
    expect(visibleText(html)).not.toContain("aaaaaaaa");
  });
});

describe("emails : vitrine pour les clients", () => {
  it("logo en tête, photo de l'équipe, titre tiré de l'objet sans le nom de la société", () => {
    const html = client();
    const logoAt = html.indexOf(ASSETS.logo.src);
    const heroAt = html.indexOf(ASSETS.equipe.src);
    const titleAt = html.indexOf("<h1");
    expect(logoAt).toBeGreaterThan(-1);
    expect(logoAt).toBeLessThan(heroAt);
    expect(heroAt).toBeLessThan(titleAt);
    expect(html).toMatch(/<h1[^>]*>Quelques précisions pour votre demande<\/h1>/);
    expect(html).toContain(`alt="L'équipe Albâtre en intervention"`.replace("'", "&#39;"));
  });

  it("ancienne mention « Assistant automatique » jamais affichée, salutation en majuscule", () => {
    const text = visibleText(client());
    expect(text).not.toMatch(/assistant automatique/i);
    expect(text).toContain("Bonjour Marie,");
  });

  it("un lien de formulaire seul sur sa ligne devient un bouton", () => {
    const html = client();
    expect(html).toMatch(new RegExp(`<a href="${APP}/completer/jeton-123"[^>]*>Compléter ma demande</a>`));
    expect(visibleText(html)).toContain("Vous pouvez les compléter ici :");
  });

  it("aperçu de la liste des messages : la première vraie phrase, sans adresse", () => {
    const html = client();
    const preheader = html.match(/<div style="display:none[^>]*>([^<]*?)(?:&nbsp;|<)/)?.[1] ?? "";
    expect(preheader).toContain("Merci pour votre demande");
    expect(preheader).not.toContain("http");
  });

  it("sans logo fourni : le nom de la société en texte", () => {
    const html = client({ logo: undefined, hero: undefined });
    expect(html).not.toMatch(/<img/);
    expect(visibleText(html).startsWith("Albâtre")).toBe(true);
  });
});

describe("emails : sécurité et marque", () => {
  it("échappe le texte : aucune balise ni attribut injecté par un nom ou un message", () => {
    const html = render({
      content: 'Bonjour <script>alert(1)</script>,\n\nVoir https://exemple.fr/"onmouseover="x et <img src=x onerror=y>',
      logo: undefined,
    });
    expect(html).not.toMatch(/<script|<img/i);
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain('"onmouseover');
  });

  it("les seules images sont celles de la société, sur le site, avec dimensions et texte alternatif", () => {
    const html = client();
    const imgs = html.match(/<img [^>]+>/g) ?? [];
    expect(imgs).toHaveLength(2);
    for (const tag of imgs) {
      expect(tag).toMatch(new RegExp(`src="${APP}/email/`));
      expect(tag).toMatch(/ width="\d+" height="\d+" alt="[^"]+"/);
    }
    expect(html).not.toMatch(/<script|<link/i);
    expect(html).toContain(BRAND.ink);
    expect(html).toContain('lang="fr"');
  });

  it("la couleur de la société est reprise si elle est valide, ignorée sinon", () => {
    expect(render({ inkColor: "#204060" })).toContain("color:#204060");
    const unsafe = render({ inkColor: "red;background:url(x)" });
    expect(unsafe).not.toContain("url(x)");
    expect(unsafe).toContain(BRAND.ink);
  });

  it("un numéro de téléphone n'est jamais coupé en fin de ligne", () => {
    const html = render({ content: "Bonjour,\n\nAppelez-nous au 07 50 88 45 91 ou au +33 1 64 00 00 00." });
    expect(html).toContain("07 50 88 45 91");
    expect(html).toContain("+33 1 64 00 00 00");
  });

  it("guillemets et ponctuation haute jamais séparés de leur mot", () => {
    const html = render();
    expect(html).toContain("dont «\u00A0Les Tilleuls\u00A0».");
    expect(html).toContain("Vos droits et notre politique de confidentialité</a>");
  });

  it("un message sans pied de page ni mention reste rendu proprement", () => {
    const text = visibleText(render({ content: "Bonjour,\n\nMerci pour votre appel.", logo: undefined }));
    expect(text).toContain("Bonjour,");
    expect(text).toContain("Merci pour votre appel.");
  });
});
