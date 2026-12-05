/**
 * Communes mises en avant par le site (fonctions PURES, testées) : le réglage `site.secteurs`
 * décide lesquelles ; la bibliothèque `src/content/communes.ts` fournit leur texte. Une commune
 * réglée sans texte n'a pas de page (pas de page « vide » où seul le nom changerait).
 */
import { communeByCode, type CommuneContent } from "@/content/communes";
import { haversineKm } from "@/lib/geo/distance";
import type { SettingValue } from "@/lib/settings";

/** Page qui présente la zone et toutes les communes. */
export const ZONE_PATH = "/lavage-de-vitres";

export function communePath(commune: Pick<CommuneContent, "slug">): string {
  return `${ZONE_PATH}/${commune.slug}`;
}

export type SectorView = {
  name: string;
  /** Ville principale du secteur. */
  city: string;
  /** Communes du secteur qui ont une page, dans l'ordre du réglage. */
  communes: CommuneContent[];
};

/** Secteurs réglés, réduits aux communes qui ont un texte (sans doublon d'un secteur à l'autre). */
export function sectorsWithPages(site: SettingValue<"site">): SectorView[] {
  const seen = new Set<string>();
  return site.secteurs
    .map((sector) => ({
      name: sector.nom,
      city: sector.ville,
      communes: sector.communes.flatMap((code) => {
        const commune = seen.has(code) ? null : communeByCode(code);
        if (!commune) return [];
        seen.add(code);
        return [commune];
      }),
    }))
    .filter((sector) => sector.communes.length > 0);
}

export function publishedCommunes(site: SettingValue<"site">): CommuneContent[] {
  return sectorsWithPages(site).flatMap((sector) => sector.communes);
}

/** Commune publiée correspondant à une adresse (`slug`), avec son secteur ; null sinon. */
export function findPublishedCommune(
  site: SettingValue<"site">,
  slug: string,
): { commune: CommuneContent; sector: SectorView } | null {
  for (const sector of sectorsWithPages(site)) {
    const commune = sector.communes.find((c) => c.slug === slug);
    if (commune) return { commune, sector };
  }
  return null;
}

/** Communes publiées les plus proches (liens « nous intervenons aussi à… »). */
export function nearbyCommunes(commune: CommuneContent, among: readonly CommuneContent[], limit = 4): CommuneContent[] {
  return among
    .filter((c) => c.citycode !== commune.citycode)
    .map((c) => ({ c, km: haversineKm(commune, c) }))
    .sort((a, b) => a.km - b.km || a.c.name.localeCompare(b.c.name, "fr"))
    .slice(0, limit)
    .map(({ c }) => c);
}
