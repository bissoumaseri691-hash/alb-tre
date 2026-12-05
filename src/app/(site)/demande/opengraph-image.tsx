import { SHARE_IMAGE_SIZE, renderShareImage } from "@/components/site/share-image";
import { THEME_COPY, siteTheme } from "@/content/site";
import { mainCitiesLabel } from "@/lib/site/identity";
import { loadSiteContext } from "@/lib/site/load";

/** Image de partage du formulaire de devis. */
export const alt = "Demande de devis gratuit";
export const size = SHARE_IMAGE_SIZE;
export const contentType = "image/png";

export default async function Image() {
  const { identity, offered } = await loadSiteContext();
  return renderShareImage({
    name: identity.name,
    title: `Devis gratuit : ${THEME_COPY[siteTheme(offered)].headline.toLowerCase()}`,
    subtitle: mainCitiesLabel(identity),
  });
}
