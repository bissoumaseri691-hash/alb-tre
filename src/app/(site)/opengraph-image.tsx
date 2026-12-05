import { SHARE_IMAGE_SIZE, renderShareImage } from "@/components/site/share-image";
import { THEME_COPY, siteTheme } from "@/content/site";
import { mainCitiesLabel } from "@/lib/site/identity";
import { loadSiteContext } from "@/lib/site/load";

/** Image de partage du site (accueil, prestations, zone…). Lue à la requête : nom et villes en base. */
export const alt = "Lavage de vitres : devis gratuit";
export const size = SHARE_IMAGE_SIZE;
export const contentType = "image/png";

export default async function Image() {
  const { identity, offered } = await loadSiteContext();
  const where = mainCitiesLabel(identity);
  return renderShareImage({
    name: identity.name,
    title: THEME_COPY[siteTheme(offered)].headline,
    subtitle: [where, identity.zoneName].filter(Boolean).join(" · ") || null,
  });
}
