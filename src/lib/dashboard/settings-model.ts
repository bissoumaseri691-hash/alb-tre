/**
 * Écran « Réglages » : fonctions pures (sans base ni réseau), testées sans PGlite.
 * Les onglets sont pilotés par l'URL : `/reglages?onglet=zone`.
 */
import type { MetaTargetField } from "@/lib/meta/mapping";

export const SETTINGS_TABS = [
  { key: "societe", label: "Société" },
  { key: "zone", label: "Zone" },
  { key: "modeles", label: "Modèles de messages" },
  { key: "collecte", label: "Collecte" },
  { key: "horaires", label: "Horaires" },
  { key: "notifications", label: "Notifications" },
  { key: "ia", label: "IA" },
  { key: "utilisateurs", label: "Utilisateurs" },
  { key: "grille", label: "Grille tarifaire" },
  { key: "site", label: "Site et prestations" },
  { key: "publicite", label: "Publicité" },
  { key: "veille", label: "Veille B2B" },
] as const;

export type SettingsTab = (typeof SETTINGS_TABS)[number]["key"];

const TAB_KEYS = new Set<string>(SETTINGS_TABS.map((t) => t.key));

/** Onglet demandé dans l'URL ; inconnu ou absent : « Société ». */
export function parseSettingsTab(value: unknown): SettingsTab {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" && TAB_KEYS.has(first) ? (first as SettingsTab) : "societe";
}

/** Lien vers un onglet. */
export function settingsTabHref(tab: SettingsTab): string {
  return tab === "societe" ? "/reglages" : `/reglages?onglet=${tab}`;
}

// ---------------------------------------------------------------------------
// Société
// ---------------------------------------------------------------------------

/** SIREN de La Poste : ses établissements ont une clé particulière (somme des chiffres multiple de 5). */
const LA_POSTE_SIREN = "356000000";

/**
 * SIRET valide : 14 chiffres et clé de Luhn (INSEE). Exception documentée de La Poste, dont les
 * SIRET ont une somme de chiffres multiple de 5. Les espaces sont tolérés.
 */
export function isValidSiret(raw: string): boolean {
  const siret = raw.replace(/\s+/g, "");
  if (!/^\d{14}$/.test(siret)) return false;
  if (siret.startsWith(LA_POSTE_SIREN) && siret !== `${LA_POSTE_SIREN}00048`) {
    return [...siret].reduce((sum, d) => sum + Number(d), 0) % 5 === 0;
  }
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    let digit = Number(siret[13 - i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

/**
 * Adresse web saisie à la main : « exemple.fr » devient « https://exemple.fr ». `null` si ce
 * n'est pas une adresse http(s) avec un nom de domaine ; chaîne vide si rien n'est saisi.
 */
export function normalizeWebUrl(raw: string): string | null {
  const value = raw.trim();
  if (value === "") return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname.includes(".") || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Zone
// ---------------------------------------------------------------------------

const CITYCODE_RE = /^(\d{5}|2[AB]\d{3})$/;

/**
 * Codes INSEE saisis dans une zone de texte (séparés par des espaces, virgules, points-virgules
 * ou retours à la ligne), sans doublon. Les entrées invalides sont renvoyées à part.
 */
export function parseCitycodes(text: string): { codes: string[]; invalid: string[] } {
  const codes: string[] = [];
  const invalid: string[] = [];
  for (const part of text.split(/[\s,;]+/)) {
    const code = part.trim().toUpperCase();
    if (!code) continue;
    if (!CITYCODE_RE.test(code)) invalid.push(part.trim());
    else if (!codes.includes(code)) codes.push(code);
  }
  return { codes, invalid };
}

/** Précision d'un résultat de géocodage (champ `type` de la Base Adresse Nationale). */
export function geocodePrecisionLabel(type: string): string {
  switch (type) {
    case "housenumber":
      return "adresse exacte";
    case "street":
      return "rue (sans numéro)";
    case "locality":
      return "lieu-dit";
    case "municipality":
      return "centre de la commune";
    default:
      return type;
  }
}

/** Lien OpenStreetMap vers un point (pour vérifier le dépôt sur une carte). */
export function mapLink(lat: number, lng: number): string {
  const la = lat.toFixed(5);
  const ln = lng.toFixed(5);
  return `https://www.openstreetmap.org/?mlat=${la}&mlon=${ln}#map=15/${la}/${ln}`;
}

// ---------------------------------------------------------------------------
// Modèles de messages
// ---------------------------------------------------------------------------

/** Texte d'un formulaire : fins de ligne Windows ramenées à « \n », espaces de bord retirés. */
export function normalizeTemplateText(text: string): string {
  return text.replace(/\r\n?/g, "\n").trim();
}

/** Vrai si le texte contient des accolades « {{ }} » mal formées. */
export function hasMalformedPlaceholders(text: string): boolean {
  return /\{\{|\}\}/.test(text.replace(/\{\{\s*[A-Za-z0-9_]+\s*\}\}/g, ""));
}

/** Lien de mini-formulaire d'exemple (même longueur qu'un vrai jeton signé, environ 150 caractères). */
const SAMPLE_TOKEN =
  "eyJpZCI6IjAwMDAwMDAwLTAwMDAtNDAwMC04MDAwLTAwMDAwMDAwMDAwMCIsImV4cCI6MTc5MDAwMDAwMH0.c2lnbmF0dXJlLWQtZXhlbXBsZS1wb3VyLWwtYXBlcmN1";

/**
 * Valeurs d'exemple pour l'aperçu d'un modèle : prénom et prestation fictifs, liens de la
 * longueur réelle (le compteur de SMS reste juste), nom et téléphone de la société réglés.
 */
export function templatePreviewValues(company: { nom: string; telephone: string }, appUrl: string): Record<string, string> {
  const base = appUrl.replace(/\/+$/, "");
  return {
    prenom: "Camille",
    service: "ménage de fin de bail",
    lien_formulaire: `${base}/completer/${SAMPLE_TOKEN}`,
    nom_societe: company.nom,
    telephone_societe: company.telephone,
    lien_desinscription: `${base}/desinscription?t=${SAMPLE_TOKEN}`,
    numero_devis: "D2026-0001",
    lien_avis: "https://g.page/r/exemple/review",
    message_devis: "Nous vous remercions de votre demande. Voici notre proposition pour le lavage de vos vitres.",
    nom_entreprise: "Cabinet Exemple Immobilier",
    accroche: "Votre cabinet gère plusieurs copropriétés près de chez nous, dont « Résidence les Tilleuls ».",
    signature: "Camille Martin",
    lien_site: base,
    sujet: "les vitres des parties communes de vos immeubles",
    objet: "Vitres des parties communes",
  };
}

// ---------------------------------------------------------------------------
// Collecte
// ---------------------------------------------------------------------------

/** Libellés des champs de la fiche proposés pour la correspondance du formulaire Meta. */
export const META_TARGET_LABELS: Record<MetaTargetField, string> = {
  full_name: "Nom complet",
  first_name: "Prénom",
  last_name: "Nom",
  email: "Email",
  phone: "Téléphone",
  postcode: "Code postal",
  city: "Ville",
  address: "Adresse",
  company_name: "Nom de la société",
  siret: "SIRET",
  client_type: "Particulier ou professionnel",
  service: "Prestation",
  type_de_bien: "Type de bien",
  surface_m2: "Surface (m²)",
  rooms: "Nombre de pièces",
  quantity: "Quantité",
  soiling_level: "Niveau de salissure",
  date_souhaitee: "Date souhaitée",
  floor: "Étage",
  elevator: "Ascenseur",
  frequence: "Fréquence souhaitée (vitres)",
  message: "Message libre",
};

/**
 * Identifiants de formulaires Meta (nombres de 6 à 25 chiffres) saisis dans une zone de texte,
 * sans doublon. Les entrées invalides sont renvoyées à part.
 */
export function parseMetaFormIds(text: string): { ids: string[]; invalid: string[] } {
  const ids: string[] = [];
  const invalid: string[] = [];
  for (const part of text.split(/[\s,;]+/)) {
    const id = part.trim();
    if (!id) continue;
    if (!/^\d{6,25}$/.test(id)) invalid.push(id);
    else if (!ids.includes(id)) ids.push(id);
  }
  return { ids, invalid };
}

// ---------------------------------------------------------------------------
// Horaires
// ---------------------------------------------------------------------------

/** Fuseaux proposés : métropole puis outre-mer (le réglage actuel est toujours ajouté). */
export const TIME_ZONE_OPTIONS = [
  { value: "Europe/Paris", label: "France métropolitaine (Europe/Paris)" },
  { value: "America/Guadeloupe", label: "Guadeloupe" },
  { value: "America/Martinique", label: "Martinique" },
  { value: "America/Cayenne", label: "Guyane" },
  { value: "Indian/Reunion", label: "La Réunion" },
  { value: "Indian/Mayotte", label: "Mayotte" },
  { value: "Pacific/Noumea", label: "Nouvelle-Calédonie" },
  { value: "Pacific/Tahiti", label: "Polynésie française (Tahiti)" },
  { value: "America/Miquelon", label: "Saint-Pierre-et-Miquelon" },
] as const;

/** Vrai si le fuseau est un identifiant IANA reconnu (« Europe/Paris »). */
export function isValidTimeZone(value: string): boolean {
  if (!/^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("fr-FR", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Heure saisie (« 8:30 », « 08:30 », « 08:30:00 ») ramenée à « HH:MM » ; `null` si invalide. */
export function normalizeHhmm(raw: string): string | null {
  const m = /^(\d{1,2})[:hH](\d{2})(?::\d{2})?$/.exec(raw.trim());
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${m[2]}`;
}

// ---------------------------------------------------------------------------
// Nombres saisis
// ---------------------------------------------------------------------------

/**
 * Nombre décimal saisi à la française (« 0,92 », « 1 000,5 ») ; `null` si ce n'est pas un nombre
 * fini. Chaîne vide : `null`.
 */
export function parseDecimal(raw: string): number | null {
  const value = raw.replace(/[\s  ]/g, "").replace(",", ".");
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(value)) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// ---------------------------------------------------------------------------
// IA
// ---------------------------------------------------------------------------

/** Identifiant de modèle plausible (« claude-haiku-5-5 », « claude-sonnet-5-5-20261001 »). */
export function isValidModelId(value: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{0,99}$/.test(value);
}

// ---------------------------------------------------------------------------
// Utilisateurs
// ---------------------------------------------------------------------------

/** Identifiant de discussion Telegram : entier, négatif pour un groupe. */
export function isValidTelegramChatId(value: string): boolean {
  return /^-?\d{1,20}$/.test(value);
}
