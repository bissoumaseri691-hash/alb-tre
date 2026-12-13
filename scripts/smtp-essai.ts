/**
 * Essai de la boîte d'envoi de la prospection (SMTP, IONOS) : un email vers VOTRE adresse.
 *
 * Usage :
 *   pnpm smtp:essai -- --to vous@exemple.fr                    email d'essai simple
 *   pnpm smtp:essai -- --to vous@exemple.fr --apercu lettre    prospection, telle qu'elle part
 *   pnpm smtp:essai -- --to vous@exemple.fr --apercu relance   relance de prospection (sans réponse)
 *   pnpm smtp:essai -- --to vous@exemple.fr --apercu vitrine   prospection en version « vitrine »
 *   pnpm smtp:essai -- --to vous@exemple.fr --apercu client    email client (logo, photo, bouton)
 *
 * Les aperçus joignent les images à l'email (elles sont sur le site une fois en production) et
 * reprennent les modèles par défaut, remplis comme en production. Lit `.env.smtp.local` s'il
 * existe (fichier ignoré par git, rempli par le dirigeant), sinon `.env.local`. N'écrit rien en
 * base, n'affiche jamais le mot de passe.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

for (const file of [".env.smtp.local", ".env.local"]) {
  if (existsSync(file)) process.loadEnvFile(file);
}

type Preview = "lettre" | "relance" | "vitrine" | "client";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** Exemple réaliste rendu comme en production ; images en pièces jointes (cid). */
async function preview(kind: Preview) {
  const m = await import("../src/lib/messaging");
  const { SETTINGS_DEFAULTS } = await import("../src/lib/settings");
  // Valeurs publiques du site ; en production, elles viennent de Réglages > Société.
  const company = {
    ...SETTINGS_DEFAULTS.societe,
    nom: "Albâtre",
    adressePublique: "77000 Melun",
    telephone: "07 50 88 45 91",
    siteWeb: "https://albatre-nettoyage.fr",
  };
  const appUrl = "https://albatre-nettoyage.fr";
  const unsubscribe = `${appUrl}/desinscription?t=apercu`;
  const prospection = kind !== "client";
  const key = kind === "relance" ? "prospection_relance" : prospection ? "prospection_syndic" : "complement_infos";
  const template = m.DEFAULT_TEMPLATES.find((t) => t.channel === "email" && t.key === key);
  if (!template) throw new Error("Modèle introuvable.");
  const values: Record<string, string> = {
    nom_societe: company.nom,
    telephone_societe: company.telephone,
    lien_desinscription: unsubscribe,
    nom_entreprise: "Cabinet Exemple Gestion",
    accroche: "Votre cabinet gère plusieurs copropriétés près de chez nous, dont « Résidence Les Tilleuls ».",
    // En production : le nom du compte CRM de la personne qui prépare l'email.
    signature: "J. Bissouma",
    lien_site: appUrl,
    prenom: "Marie",
    service: "nettoyage de vitres",
    lien_formulaire: `${appUrl}/completer/apercu`,
    sujet: "les vitres des parties communes de vos immeubles",
    objet: "Vitres des parties communes",
  };
  const allowed = [...template.variables];
  const rendered = m.renderTemplate(template.body, values, allowed);
  // Comme en production : aucune mention « Assistant automatique » (décision du 13 décembre 2026).
  const text = rendered + m.buildEmailFooter(company, unsubscribe, prospection ? "prospection" : "reponse_demande", appUrl);
  const label = { lettre: "prospection, version lettre", relance: "relance de prospection", vitrine: "prospection, version vitrine", client: "email client" }[kind];
  const subject = `[Aperçu ${label}] ${m.renderTemplate(template.subject ?? "", values, allowed)}`;

  const assets = m.emailAssets(appUrl, company.nom);
  const files: Array<{ cid: string; file: string }> = [];
  const attach = (image: (typeof assets)["logo"], file: string) => {
    const cid = `${file.replace(/\W/g, "-")}@albatre-nettoyage.fr`;
    files.push({ cid, file });
    return { ...image, src: `cid:${cid}` };
  };
  const html = m.renderEmailHtml({
    subject,
    content: text,
    companyName: company.nom,
    inkColor: company.couleurPrincipale,
    layout: kind === "lettre" || kind === "relance" ? "lettre" : "vitrine",
    logo: attach(assets.logo, "logo-albatre.png"),
    ...(kind === "lettre" || kind === "relance" ? {} : { hero: kind === "vitrine" ? attach(assets.partiesCommunes, "parties-communes.jpg") : attach(assets.equipe, "equipe-vitres.jpg") }),
  });
  const attachments = files.map((f) => ({ filename: f.file, cid: f.cid, content: readFileSync(path.join("public", "email", f.file)) }));
  return { subject, text, html, attachments };
}

async function main(): Promise<void> {
  const { normalizeEmail } = await import("../src/lib/crm/normalize");
  const recipient = normalizeEmail(arg("--to"));
  if (!recipient) {
    console.error("Indiquez votre adresse : pnpm smtp:essai -- --to vous@exemple.fr");
    process.exit(1);
  }
  const { isSmtpConfigured, maskEmail } = await import("../src/lib/messaging");
  const { resolveSmtpConfig, smtpTransportOptions } = await import("../src/lib/messaging/smtp");
  if (!isSmtpConfigured()) {
    console.error("Boîte non configurée : SMTP_HOST, SMTP_USER et SMTP_PASSWORD manquent (fichier .env.smtp.local).");
    process.exit(1);
  }
  const kind = arg("--apercu");
  if (kind !== undefined && !["lettre", "relance", "vitrine", "client"].includes(kind)) {
    console.error("Aperçu inconnu : lettre, relance, vitrine ou client.");
    process.exit(1);
  }
  const mail = kind
    ? await preview(kind as Preview)
    : {
        subject: "Essai de la boîte d'envoi de la prospection",
        text: "Si vous lisez ce message, la boîte d'envoi de la prospection fonctionne.\nRegardez aussi s'il est arrivé en boîte de réception ou dans les indésirables.",
      };
  // Destinataire choisi par vous : envoi réel, directement par la boîte (pièces jointes en ligne).
  const config = resolveSmtpConfig();
  const nodemailer = await import("nodemailer");
  const transport = nodemailer.createTransport(smtpTransportOptions(config));
  const info = await transport.sendMail({ from: config.from, to: recipient, ...mail });
  console.log(`Envoyé à ${maskEmail(recipient)} (Message-ID ${info.messageId}).`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : "Échec de l'essai.");
  process.exit(1);
});
