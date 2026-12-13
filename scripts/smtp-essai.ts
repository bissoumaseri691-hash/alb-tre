/**
 * Essai de la boîte d'envoi de la prospection (SMTP, IONOS) : un email simple vers VOTRE adresse.
 *
 * Usage : pnpm smtp:essai -- --to vous@exemple.fr
 *
 * Lit `.env.smtp.local` s'il existe (fichier ignoré par git, à remplir soi-même avec SMTP_HOST,
 * SMTP_PORT, SMTP_USER, SMTP_PASSWORD et, si besoin, PROSPECTION_EMAIL_FROM), sinon
 * `.env.local`. N'écrit rien en base, n'affiche jamais le mot de passe.
 */
import { existsSync } from "node:fs";

for (const file of [".env.smtp.local", ".env.local"]) {
  if (existsSync(file)) process.loadEnvFile(file);
}

async function main(): Promise<void> {
  const i = process.argv.indexOf("--to");
  const to = i >= 0 ? process.argv[i + 1] : undefined;
  const { normalizeEmail } = await import("../src/lib/crm/normalize");
  const recipient = normalizeEmail(to);
  if (!recipient) {
    console.error("Indiquez votre adresse : pnpm smtp:essai -- --to vous@exemple.fr");
    process.exit(1);
  }
  const { createSmtpEmailProvider, isSmtpConfigured, maskEmail } = await import("../src/lib/messaging");
  if (!isSmtpConfigured()) {
    console.error("Boîte non configurée : SMTP_HOST, SMTP_USER et SMTP_PASSWORD manquent (fichier .env.smtp.local).");
    process.exit(1);
  }
  // Destinataire choisi par vous : envoi réel, sans la redirection des essais.
  const provider = createSmtpEmailProvider({ appEnv: "production" });
  const res = await provider.send({
    to: recipient,
    subject: "Essai de la boîte d'envoi de la prospection",
    text: "Si vous lisez ce message, la boîte d'envoi de la prospection fonctionne.\nRegardez aussi s'il est arrivé en boîte de réception ou dans les indésirables.",
    idempotencyKey: `essai-smtp:${Date.now()}`,
  });
  console.log(`Envoyé à ${maskEmail(recipient)} (Message-ID ${res.providerId}).`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : "Échec de l'essai.");
  process.exit(1);
});
