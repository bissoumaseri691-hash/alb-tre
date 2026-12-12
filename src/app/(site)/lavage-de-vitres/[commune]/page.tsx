import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { QuoteCard } from "@/components/site/quote-card";
import { Breadcrumbs, CallToAction, CheckList, FaqSection, breadcrumbJsonLd, type Crumb } from "@/components/site/sections";
import { CARD_SIZES_HALF, CARD_SIZES_THIRD, PhotoFrame } from "@/components/site/site-photo";
import type { CommuneContent } from "@/content/communes";
import { photosForCards } from "@/content/photos";
import { offeredServicePages } from "@/content/services";
import { HOME_FAQ } from "@/content/site";
import { offeredWindowPlaces } from "@/lib/domain";
import { ZONE_PATH, communePath, findPublishedCommune, nearbyCommunes, publishedCommunes } from "@/lib/site/communes";
import { businessEntityJsonLd, faqJsonLd, serializeJsonLd } from "@/lib/site/identity";
import { prepareDemandeForm } from "@/lib/site/form";
import { loadSiteContext } from "@/lib/site/load";

/**
 * Page « Nettoyage de vitres à {commune} ». Publiée seulement pour une commune du réglage
 * `site.secteurs` qui a un texte propre (src/content/communes.ts), et tant qu'une prestation de
 * vitres est proposée.
 */
type Props = { params: Promise<{ commune: string }> };

async function loadPage(slug: string) {
  const context = await loadSiteContext();
  if (offeredWindowPlaces(context.offered).length === 0) return null;
  const found = findPublishedCommune(context.site, slug);
  return found ? { ...context, ...found } : null;
}

function pageTitle(commune: CommuneContent): string {
  return `Nettoyage de vitres ${commune.inName}`;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await loadPage((await params).commune);
  if (!page) return { title: "Page introuvable", robots: { index: false, follow: false } };
  const { commune, identity, indexable } = page;
  // Titre de l'onglet : « Laveur de vitres à Melun (77) » ; le h1 et la description disent
  // « Nettoyage de vitres à Melun » : deux formulations très recherchées (« nettoyage de vitres »
  // l'est six fois plus que « lavage de vitres », audit OpenSEO du 12 décembre 2026), l'adresse
  // garde « lavage ».
  const title = `Laveur de vitres ${commune.inName} (${commune.postcode.slice(0, 2)}) | ${identity.name}`;
  return {
    title: { absolute: title },
    description: commune.metaDescription,
    alternates: { canonical: communePath(commune) },
    robots: indexable ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: { type: "website", locale: "fr_FR", siteName: identity.name, title, description: commune.metaDescription, url: communePath(commune) },
  };
}

export default async function CommunePage({ params }: Props) {
  const page = await loadPage((await params).commune);
  if (!page) notFound();
  const { commune, sector, identity, siteUrl, offered, site } = page;
  const form = await prepareDemandeForm("site-commune");
  const services = offeredServicePages(offered);
  const servicePhotos = photosForCards(services.map((s) => s.service));
  const nearby = nearbyCommunes(commune, publishedCommunes(site));
  const crumbs: Crumb[] = [
    { name: "Accueil", path: "/" },
    { name: "Zone d'intervention", path: ZONE_PATH },
    { name: commune.name, path: communePath(commune) },
  ];
  const provider = businessEntityJsonLd(identity, siteUrl);
  const jsonLd: Array<Record<string, unknown>> = [
    {
      "@context": "https://schema.org",
      "@type": "Service",
      name: pageTitle(commune),
      serviceType: "Lavage de vitres",
      url: `${siteUrl}${communePath(commune)}`,
      description: commune.metaDescription,
      areaServed: { "@type": "City", name: commune.name, address: { "@type": "PostalAddress", postalCode: commune.postcode, addressCountry: "FR" } },
      provider,
    },
    breadcrumbJsonLd(crumbs, siteUrl),
  ];
  const faq = [...commune.faq, HOME_FAQ[0]];
  const faqLd = faqJsonLd(faq);
  if (faqLd) jsonLd.push(faqLd);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />

      <section className="site-hero">
        <div className="site-container grid items-start gap-10 py-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14 lg:py-16">
          <div className="space-y-6 lg:pt-2">
            <Breadcrumbs items={crumbs} />
            <p className="site-eyebrow">
              {sector.name} · {commune.postcode}
            </p>
            <h1 className="site-h1">{pageTitle(commune)}</h1>
            <span className="site-vein" aria-hidden="true" />
            <p className="max-w-xl text-lg leading-relaxed text-[#3C4956]">{commune.intro}</p>
            <CheckList
              items={["Devis gratuit, établi à partir de vos réponses et de vos photos", "Maisons, appartements, commerces et copropriétés", "Une fois, ou à intervalle régulier"]}
            />
          </div>
          <QuoteCard
            mode="vitres"
            form={form}
            identity={identity}
            offered={offered}
            title={`Votre devis ${commune.inName}`}
            defaultPostcode={commune.postcode}
            defaultCity={commune.name}
          />
        </div>
      </section>

      <section className="site-section" aria-labelledby="titre-sur-place">
        <div className="site-container">
          <div className="max-w-2xl space-y-4">
            <p className="site-eyebrow">Sur place</p>
            <h2 id="titre-sur-place" className="site-h2">
              Vos vitres {commune.inName}
            </h2>
          </div>
          <div className="mt-10 grid gap-5 md:grid-cols-3">
            {commune.highlights.map((h) => (
              <article key={h.title} className="site-card p-6 sm:p-7">
                <h3 className="font-display text-lg font-semibold">{h.title}</h3>
                <p className="mt-2 leading-relaxed text-[#3C4956]">{h.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="site-section site-band" aria-labelledby="titre-conseil">
        <div className="site-container max-w-3xl space-y-5">
          <p className="site-eyebrow">Notre conseil</p>
          <h2 id="titre-conseil" className="sr-only">
            Notre conseil {commune.inName}
          </h2>
          <span className="site-vein" aria-hidden="true" />
          <p className="font-display text-2xl leading-snug sm:text-[1.7rem]">{commune.advice}</p>
        </div>
      </section>

      {services.length > 0 ? (
        <section className="site-section" aria-labelledby="titre-prestations">
          <div className="site-container">
            <div className="max-w-2xl space-y-4">
              <p className="site-eyebrow">Prestations</p>
              <h2 id="titre-prestations" className="site-h2">
                Ce que nous lavons {commune.inName}
              </h2>
            </div>
            <div className={`mt-10 grid gap-5 ${services.length === 3 ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
              {services.map((s, i) => (
                <article key={s.slug} className="site-card flex flex-col overflow-hidden">
                  {servicePhotos ? (
                    <PhotoFrame
                      photo={servicePhotos[i]}
                      className="aspect-[3/2]"
                      sizes={services.length === 3 ? CARD_SIZES_THIRD : CARD_SIZES_HALF}
                    />
                  ) : null}
                  <div className="flex flex-1 flex-col p-6 sm:p-7">
                    <h3 className="font-display text-lg font-semibold">{s.shortName}</h3>
                    <p className="mt-2 flex-1 leading-relaxed text-[#3C4956]">{s.included.slice(0, 2).join(". ")}.</p>
                    <Link href={`/prestations/${s.slug}`} className="site-link-arrow mt-5 self-start">
                      Voir la prestation
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      <FaqSection title={`Vos questions ${commune.inName}`} items={faq} />

      {nearby.length > 0 ? (
        <section className="site-section" aria-labelledby="titre-alentours">
          <div className="site-container space-y-6">
            <h2 id="titre-alentours" className="font-display text-2xl font-semibold">
              Nous intervenons aussi près de {commune.name}
            </h2>
            <ul className="flex flex-wrap gap-2">
              {nearby.map((c) => (
                <li key={c.citycode}>
                  <Link href={communePath(c)} className="site-choice no-underline hover:border-[#1C2B3A]">
                    {`Lavage de vitres ${c.inName}`}
                  </Link>
                </li>
              ))}
            </ul>
            <p>
              <Link href={ZONE_PATH} className="site-link-arrow">
                Toute notre zone d&apos;intervention
              </Link>
            </p>
          </div>
        </section>
      ) : null}

      <CallToAction identity={identity} title={`Vos vitres ${commune.inName}, sans traces`} />
    </>
  );
}
