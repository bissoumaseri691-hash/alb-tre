import type { SettingValue } from "@/lib/settings";

/**
 * Fonctions pures d'affichage de l'identité de la société (réglage `societe`),
 * partagées par la mise en page publique et la politique de confidentialité.
 */

type Societe = SettingValue<"societe">;

/** Valeur par défaut du nom tant que le dirigeant ne l'a pas renseigné. */
export const COMPANY_NAME_PLACEHOLDER = "[NOM_SOCIETE]";

/** Couleur neutre de l'application (même valeur que `--brand` dans globals.css). */
export const DEFAULT_BRAND_COLOR = "#0f766e";

export function isCompanyNameConfigured(nom: string): boolean {
  const trimmed = nom.trim();
  return trimmed.length > 0 && trimmed !== COMPANY_NAME_PLACEHOLDER;
}

/** Nom affiché dans l'en-tête public ; libellé neutre tant que le nom n'est pas défini. */
export function displayCompanyName(societe: Pick<Societe, "nom">, fallback = "Service de nettoyage"): string {
  return isCompanyNameConfigured(societe.nom) ? societe.nom.trim() : fallback;
}

/**
 * Couleur principale utilisable dans un attribut `style` : uniquement un code
 * hexadécimal (#abc ou #aabbcc). Toute autre valeur (y compris une tentative
 * d'injection CSS) retombe sur la couleur neutre.
 */
export function safeBrandColor(value: string | null | undefined): string {
  const v = (value ?? "").trim();
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v) ? v : DEFAULT_BRAND_COLOR;
}

export type ControllerIdentity = {
  /** Nom commercial, ou mention « à compléter ». */
  name: string;
  legalName: string | null;
  siret: string | null;
  address: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  /** Champs obligatoires pour la politique de confidentialité encore vides. */
  missing: string[];
};

function filled(value: string): string | null {
  const v = value.trim();
  return v.length > 0 ? v : null;
}

/** Responsable du traitement, tel qu'il doit apparaître dans la politique de confidentialité. */
export function describeController(societe: Societe): ControllerIdentity {
  const nameOk = isCompanyNameConfigured(societe.nom);
  const identity: ControllerIdentity = {
    name: nameOk ? societe.nom.trim() : "[à compléter : nom de la société]",
    legalName: filled(societe.raisonSociale),
    siret: filled(societe.siret),
    address: filled(societe.adresse),
    email: filled(societe.email),
    phone: filled(societe.telephone),
    website: filled(societe.siteWeb),
    missing: [],
  };
  if (!nameOk) identity.missing.push("nom de la société");
  if (!identity.legalName) identity.missing.push("raison sociale");
  if (!identity.siret) identity.missing.push("SIRET");
  if (!identity.address) identity.missing.push("adresse du siège");
  if (!identity.email) identity.missing.push("email de contact");
  return identity;
}
