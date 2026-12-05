import { SHARE_IMAGE_SIZE, renderShareImage } from "@/components/site/share-image";
import { communeBySlug } from "@/content/communes";
import { loadSiteContext } from "@/lib/site/load";

/** Image de partage d'une page de commune : « Lavage de vitres à {commune} ». */
export const alt = "Lavage de vitres près de chez vous : devis gratuit";
export const size = SHARE_IMAGE_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ commune: string }> }) {
  const [{ identity }, { commune: slug }] = await Promise.all([loadSiteContext(), params]);
  const commune = communeBySlug(slug);
  return renderShareImage({
    name: identity.name,
    title: commune ? `Lavage de vitres ${commune.inName}` : "Lavage de vitres",
    subtitle: commune ? [commune.postcode, identity.zoneName].filter(Boolean).join(" · ") : identity.zoneName,
  });
}
