/**
 * Plan du site (fonction PURE, testée) : seulement les pages publiques indexables, d'après les
 * réglages (prestations proposées, communes mises en avant).
 * Hors plan : /demande/merci et /mentions-legales (non indexées).
 */
import { offeredServicePages } from "@/content/services";
import { TAX_CREDIT_PATH } from "@/content/site";
import { VERANDA_PATH } from "@/content/veranda";
import { offeredWindowPlaces } from "@/lib/domain";
import type { SettingValue } from "@/lib/settings";
import { ZONE_PATH, communePath, publishedCommunes } from "./communes";

export type SitemapEntry = { path: string; priority: number; changeFrequency: "monthly" | "yearly" };

export function sitemapEntries(p: {
  offered: readonly string[];
  site: SettingValue<"site">;
  /** Page « Tarifs » publiée (réglage activé et grille des particuliers réglée). */
  pricesPage?: boolean;
  /** Page « Crédit d'impôt » publiée (crédit d'impôt activé avec son numéro, société de vitres). */
  taxCreditPage?: boolean;
  /** Page « Nettoyage de véranda » publiée (société de vitres qui lave les vitres des particuliers). */
  verandaPage?: boolean;
}): SitemapEntry[] {
  const entries: SitemapEntry[] = [
    { path: "/", priority: 1, changeFrequency: "monthly" },
    { path: "/demande", priority: 0.8, changeFrequency: "monthly" },
  ];
  if (p.pricesPage) entries.push({ path: "/tarifs", priority: 0.8, changeFrequency: "monthly" });
  if (p.taxCreditPage) entries.push({ path: TAX_CREDIT_PATH, priority: 0.8, changeFrequency: "monthly" });
  if (p.verandaPage) entries.push({ path: VERANDA_PATH, priority: 0.7, changeFrequency: "monthly" });
  for (const page of offeredServicePages(p.offered)) {
    entries.push({ path: `/prestations/${page.slug}`, priority: 0.8, changeFrequency: "monthly" });
  }
  const communes = offeredWindowPlaces(p.offered).length > 0 ? publishedCommunes(p.site) : [];
  if (communes.length > 0) {
    entries.push({ path: ZONE_PATH, priority: 0.7, changeFrequency: "monthly" });
    for (const commune of communes) entries.push({ path: communePath(commune), priority: 0.7, changeFrequency: "monthly" });
  }
  entries.push({ path: "/confidentialite", priority: 0.2, changeFrequency: "yearly" });
  return entries;
}
