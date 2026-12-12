/**
 * Nom en clair d'une page du site à partir de son chemin (origine des demandes dans le CRM).
 * Fonction PURE (testée).
 */
import { communeBySlug } from "@/content/communes";
import { servicePageBySlug } from "@/content/services";
import { TAX_CREDIT_PATH } from "@/content/site";
import { VERANDA_PATH } from "@/content/veranda";
import { ZONE_PATH } from "./communes";

export function sitePageLabel(path: string): string {
  const clean = path.length > 1 ? path.replace(/\/+$/, "") : path;
  if (clean === "/") return "Accueil";
  if (clean === "/demande") return "Formulaire de devis";
  if (clean === "/tarifs") return "Tarifs";
  if (clean === TAX_CREDIT_PATH) return "Crédit d'impôt";
  if (clean === VERANDA_PATH) return "Nettoyage de véranda";
  if (clean === ZONE_PATH) return "Zone d'intervention";
  const commune = clean.startsWith(`${ZONE_PATH}/`) ? communeBySlug(clean.slice(ZONE_PATH.length + 1)) : null;
  if (commune) return `Page commune : ${commune.name}`;
  const service = clean.startsWith("/prestations/") ? servicePageBySlug(clean.slice("/prestations/".length)) : null;
  if (service) return `Prestation : ${service.shortName}`;
  return clean;
}
