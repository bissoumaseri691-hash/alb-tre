import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { QuoteCard } from "@/components/site/quote-card";
import { Breadcrumbs, CallToAction, breadcrumbJsonLd, type Crumb } from "@/components/site/sections";
import { offeredWindowPlaces } from "@/lib/domain";
import { ZONE_PATH, communePath, sectorsWithPages } from "@/lib/site/communes";
import { mainCitiesLabel, serializeJsonLd, type SiteIdentity } from "@/lib/site/identity";
import { prepareDemandeForm } from "@/lib/site/form";
import { loadSiteContext } from "@/lib/site/load";
import { metaDescription } from "@/lib/site/seo";

/** Zone d'intervention : secteurs et communes (réglage `site.secteurs`), chacune avec sa page. */

function zoneTitle(identity: SiteIdentity): string {
  if (identity.zoneName) return `Lavage de vitres dans le ${identity.zoneName}`;
  const where = mainCitiesLabel(identity);
  return where ? `Lavage de vitres autour de ${where}` : "Lavage de vitres : notre zone d'intervention";
}

async function loadPage() {
  const context = await loadSiteContext();
  const sectors = sectorsWithPages(context.site);
  if (offeredWindowPlaces(context.offered).length === 0 || sectors.length === 0) return null;
  return { ...context, sectors };
}

export async function generateMetadata(): Promise<Metadata> {
  const page = await loadPage();
  if (!page) return { title: "Page introuvable", robots: { index: false, follow: false } };
  const { identity, indexable, sectors } = page;
  const deptCode = sectors[0]?.communes[0]?.postcode.slice(0, 2) ?? null;
  const title = identity.zoneName
    ? `Laveur de vitres en ${identity.zoneName}${deptCode ? ` (${deptCode})` : ""} | ${identity.name}`
    : `${zoneTitle(identity)} | ${identity.name}`;
  const names = sectors.flatMap((s) => s.communes.map((c) => c.name));
  const description = metaDescription([
    [`Lavage de vitres à ${names.slice(0, 6).join(", ")}${names.length > 6 ? " et alentours" : ""}.`, `Lavage de vitres à ${names.slice(0, 4).join(", ")} et alentours.`],
    ["Particuliers, commerces et copropriétés, devis gratuit.", "Devis gratuit."],
  ]);
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: ZONE_PATH },
    robots: indexable ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: { type: "website", locale: "fr_FR", siteName: identity.name, title, description, url: ZONE_PATH },
  };
}

export default async function ZonePage() {
  const page = await loadPage();
  if (!page) notFound();
  const { identity, siteUrl, offered, sectors } = page;
  const form = await prepareDemandeForm("site-zone");
  const crumbs: Crumb[] = [
    { name: "Accueil", path: "/" },
    { name: "Zone d'intervention", path: ZONE_PATH },
  ];
  const where = mainCitiesLabel(identity);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbJsonLd(crumbs, siteUrl)) }} />

      <section className="site-hero">
        <div className="site-container grid items-start gap-10 py-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14 lg:py-16">
          <div className="space-y-6 lg:pt-2">
            <Breadcrumbs items={crumbs} />
            <p className="site-eyebrow">Zone d&apos;intervention</p>
            <h1 className="site-h1">{zoneTitle(identity)}</h1>
            <span className="site-vein" aria-hidden="true" />
            <p className="max-w-xl text-lg leading-relaxed text-[#3C4956]">
              {where && identity.radiusKm
                ? `Nous intervenons autour de ${where}, dans un rayon d'environ ${identity.radiusKm} km. `
                : ""}
              Chaque commune a ses vitres : immeubles anciens, pavillons avec baies, vitrines, maisons en lisière de forêt ou au
              bord de l&apos;eau. Choisissez la vôtre pour nos conseils sur place.
            </p>
            <p className="max-w-xl text-[#3C4956]">
              Votre commune n&apos;est pas dans la liste ? Indiquez votre code postal dans le formulaire : nous vous confirmons
              rapidement si nous pouvons intervenir.
            </p>
          </div>
          <QuoteCard
            mode="vitres" form={form} identity={identity} offered={offered} />
        </div>
      </section>

      <section className="site-section" aria-labelledby="titre-communes">
        <div className="site-container space-y-12">
          <h2 id="titre-communes" className="sr-only">
            Communes desservies
          </h2>
          {sectors.map((sector) => (
            <div key={sector.name} className="space-y-6">
              <h3 className="site-h2">{sector.name}</h3>
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {sector.communes.map((c) => (
                  <li key={c.citycode}>
                    <Link href={communePath(c)} className="site-card group flex h-full flex-col p-6 no-underline transition-colors hover:border-[#8A806F]">
                      <span className="font-display text-xl font-semibold text-[#1C2B3A]">{c.name}</span>
                      <span className="text-sm text-[#5B6670]">{c.postcode}</span>
                      <span className="mt-3 flex-1 text-[#3C4956]">{c.highlights.map((h) => h.title).join(" · ")}</span>
                      <span className="site-link-arrow mt-4 self-start">{`Lavage de vitres ${c.inName}`}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <CallToAction identity={identity} />
    </>
  );
}
