import { SHARE_IMAGE_SIZE, renderShareImage } from "@/components/site/share-image";
import { servicePageBySlug } from "@/content/services";
import { mainCitiesLabel } from "@/lib/site/identity";
import { loadSiteContext } from "@/lib/site/load";

/** Image de partage d'une page de prestation. */
export const alt = "Lavage de vitres : devis gratuit";
export const size = SHARE_IMAGE_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const [{ identity }, { slug }] = await Promise.all([loadSiteContext(), params]);
  const page = servicePageBySlug(slug);
  return renderShareImage({ name: identity.name, title: page?.h1 ?? "Lavage de vitres", subtitle: mainCitiesLabel(identity) });
}
