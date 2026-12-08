/**
 * Consentement aux traceurs publicitaires du site (SPEC « Conformité » : le pixel Meta et tout
 * traceur publicitaire exigent un consentement préalable). Fonctions pures, partagées par le
 * bandeau (navigateur) et les tests.
 *
 * - Le choix est gardé 6 mois (durée recommandée par la CNIL), puis redemandé.
 * - Le cookie du choix est strictement nécessaire (il mémorise un refus) : pas de consentement requis.
 * - Sans pixel réglé, aucun bandeau : le site ne dépose aucun traceur.
 */

export const CONSENT_COOKIE = "albatre_consentement_pub";
/** 6 mois, en secondes. */
export const CONSENT_MAX_AGE_SECONDS = 182 * 24 * 3600;
/** Événement du navigateur qui rouvre le bandeau (lien « Cookies » du pied de page). */
export const CONSENT_OPEN_EVENT = "albatre:cookies";
/** Pages où une demande vient d'être envoyée : événement « Lead » du pixel. */
export const LEAD_PATHS: readonly string[] = ["/demande/merci"];

export type ConsentChoice = "oui" | "non";

/** Délai avant l'apparition du bandeau : la page s'affiche d'abord (rien n'est chargé avant le choix). */
export const CONSENT_SHOW_DELAY_MS = 1200;

/** `intro` : phrase d'accroche, masquée sur téléphone pour que le bandeau cache moins la page. */
export type ConsentCopy = { title: string; intro: string | null; text: string; note: string };

/**
 * Textes du bandeau. Inciter sans forcer (règles de la CNIL) : dire honnêtement à quoi sert
 * l'accord pour une petite entreprise, ton humain ; « Refuser » reste neutre et aussi visible
 * qu'« Accepter » (pas de culpabilisation, pas de bouton plus discret). Après l'envoi d'une
 * demande (page « merci »), un texte adapté : c'est là que la mesure compte le plus.
 * Nom et commune viennent des réglages.
 */
export function consentCopy(p: { companyName: string; city: string | null; afterLead: boolean }): ConsentCopy {
  const purpose = "pour ne garder que celles qui servent. Sans accord, rien n'est chargé.";
  // Espaces insécables dans « Cookies » : les guillemets ne restent jamais seuls en bout de ligne.
  const note = "Choix gardé 6 mois, modifiable à tout moment (lien «\u00a0Cookies\u00a0» en bas de page).";
  if (p.afterLead) {
    return {
      title: "Merci pour votre demande !",
      intro: null,
      text: `Un dernier coup de pouce ? Avec votre accord, le pixel de Meta (Facebook, Instagram) nous dit si votre demande vient de nos publicités, ${purpose}`,
      note,
    };
  }
  const city = p.city?.trim();
  return {
    title: `Un coup de pouce pour ${p.companyName.trim()} ?`,
    intro: `Nous sommes une petite entreprise${city ? ` basée à ${city}` : " locale"}.`,
    text: `Avec votre accord, le pixel de Meta (Facebook, Instagram) nous dit si nos publicités vous ont amené ici, ${purpose}`,
    note,
  };
}

/** Choix lu dans `document.cookie` ; null s'il n'a pas encore été donné (ou a expiré). */
export function readConsent(cookieHeader: string): ConsentChoice | null {
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === CONSENT_COOKIE) {
      const value = decodeURIComponent(rest.join("="));
      return value === "oui" || value === "non" ? value : null;
    }
  }
  return null;
}

/** Cookie du choix : site entier, 6 mois, `SameSite=Lax`, `Secure` en HTTPS. */
export function consentCookie(choice: ConsentChoice, secure: boolean): string {
  return `${CONSENT_COOKIE}=${choice}; Path=/; Max-Age=${CONSENT_MAX_AGE_SECONDS}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/** Identifiant de pixel affichable (chiffres seulement), sinon null : rien n'est chargé. */
export function validPixelId(value: string | null | undefined): string | null {
  return value && /^\d{5,25}$/.test(value) ? value : null;
}

/** Cookies de Meta à effacer quand l'accord est retiré (noms des cookies posés par le pixel). */
export const META_COOKIES = ["_fbp", "_fbc"] as const;

/** Lignes `document.cookie` qui effacent un cookie, pour le domaine courant et son domaine parent. */
export function expireCookieLines(name: string, hostname: string): string[] {
  const parts = hostname.split(".");
  const domains = new Set<string>([""]);
  for (let i = 0; i < parts.length - 1; i++) domains.add(`; Domain=.${parts.slice(i).join(".")}`);
  return [...domains].map((d) => `${name}=; Path=/; Max-Age=0${d}`);
}
