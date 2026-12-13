import { env } from "@/lib/env";
import { firstNameOnly, maskEmail, maskPhone } from "@/lib/crm/normalize";

/**
 * Masquage pour les journaux et l'interface : jamais d'email, de téléphone ni de secret en clair.
 * (CLAUDE.md : « utiliser les fonctions de masquage de lib/messaging ».)
 */
export { maskEmail, maskPhone };

/** Masque un destinataire selon son canal. */
export function maskRecipient(channel: string, recipient: string | null | undefined): string {
  if (!recipient) return "";
  return channel === "email" ? maskEmail(recipient) : maskPhone(recipient);
}

const EMAIL_IN_TEXT_RE = /[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[^\s@<>"'(),;:]+/g;
/** Suite de chiffres ressemblant à un numéro de téléphone (avec séparateurs éventuels). */
const PHONE_IN_TEXT_RE = /\+?\d[\d\s.\-()]{6,}\d/g;
const TELEGRAM_TOKEN_RE = /bot\d+:[A-Za-z0-9_-]+/g;
const KNOWN_KEY_PATTERNS = [/xkeysib-[A-Za-z0-9-]+/g, /xsmtpsib-[A-Za-z0-9-]+/g, /\bre_[A-Za-z0-9_]{8,}/g];

/**
 * Message d'erreur sûr à stocker (`messages.status_detail`) ou à journaliser :
 * sans secret (valeurs des variables d'environnement sensibles, clés d'API), sans email
 * ni téléphone en clair, tronqué.
 */
export function sanitizeErrorMessage(err: unknown, maxLength = 300): string {
  let text = err instanceof Error ? `${err.name === "Error" ? "" : `${err.name} : `}${err.message}` : String(err);

  // Valeurs exactes des secrets connus (si une bibliothèque les recopie dans un message).
  const e = safeEnv();
  if (e) {
    for (const secret of [
      e.RESEND_API_KEY,
      e.BREVO_API_KEY,
      e.TELEGRAM_BOT_TOKEN,
      e.TOKEN_SIGNING_SECRET,
      e.OPT_OUT_PEPPER,
      e.SUPABASE_SECRET_KEY,
      e.ANTHROPIC_API_KEY,
      e.META_APP_SECRET,
      e.META_PAGE_ACCESS_TOKEN,
      e.SMTP_PASSWORD,
    ]) {
      if (secret && secret.length >= 6) text = text.split(secret).join("***");
    }
  }
  text = text.replace(TELEGRAM_TOKEN_RE, "bot***");
  for (const re of KNOWN_KEY_PATTERNS) text = text.replace(re, "***");
  text = text.replace(EMAIL_IN_TEXT_RE, (m) => maskEmail(m));
  text = text.replace(PHONE_IN_TEXT_RE, "[numéro masqué]");
  text = text.replace(/\s+/g, " ").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function safeEnv(): ReturnType<typeof env> | null {
  try {
    return env();
  } catch {
    return null;
  }
}

/**
 * Prénom affichable dans une notification ou un résumé : un seul mot, uniquement des lettres,
 * traits d'union et apostrophes. Tout ce qui ressemble à un numéro, un email ou une adresse
 * est écarté (null) : on préfère ne rien afficher plutôt que divulguer une donnée.
 */
export function sanitizeFirstName(raw: string | null | undefined): string | null {
  const first = firstNameOnly(raw);
  if (!first) return null;
  const candidate = first.normalize("NFC").slice(0, 40);
  if (!/^[\p{L}][\p{L}\p{M}'’-]*$/u.test(candidate)) return null;
  return candidate;
}
