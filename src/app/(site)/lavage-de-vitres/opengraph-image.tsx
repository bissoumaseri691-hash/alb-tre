import { SHARE_IMAGE_SIZE, renderShareImage } from "@/components/site/share-image";
import { mainCitiesLabel } from "@/lib/site/identity";
import { loadSiteContext } from "@/lib/site/load";

/** Image de partage de la page « zone d'intervention » (les communes ont la leur). */
export const alt = "Lavage de vitres : notre zone d'intervention";
export const size = SHARE_IMAGE_SIZE;
export const contentType = "image/png";

export default async function Image() {
  const { identity } = await loadSiteContext();
  return renderShareImage({
    name: identity.name,
    title: identity.zoneName ? `Lavage de vitres dans le ${identity.zoneName}` : "Lavage de vitres près de chez vous",
    subtitle: mainCitiesLabel(identity),
  });
}
