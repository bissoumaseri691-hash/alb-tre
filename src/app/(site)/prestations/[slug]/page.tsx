import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { QuoteCard } from "@/components/site/quote-card";
import { Breadcrumbs, CallToAction, CheckList, FaqSection, breadcrumbJsonLd, type Crumb } from "@/components/site/sections";
import { FEATURE_SIZES, PhotoFrame } from "@/components/site/site-photo";
import { photoForService } from "@/content/photos";
import { offeredServicePages, servicePageBySlug, type ServicePage } from "@/content/services";
import { howItWorks } from "@/content/site";
import { ZONE_PATH, communePath, publishedCommunes } from "@/lib/site/communes";
import { businessEntityJsonLd, faqJsonLd, mainCitiesLabel, serializeJsonLd } from "@/lib/site/identity";
import { prepareDemandeForm } from "@/lib/site/form";
import { loadSiteContext } from "@/lib/site/load";

/** Page d'une prestation (src/content/services.ts), publiée seulement si elle est proposée. */
type Props = { params: Promise<{ slug: string }> };

function servicePath(page: ServicePage): string {
  return `/prestations/${page.slug}`;
}

async function loadPage(slug: string) {
  const context = await loadSiteContext();
  const page = servicePageBySlug(slug);
  if (!page || !context.offered.includes(page.service)) return null;
  return { ...context, page };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const data = await loadPage((await params).slug);
  if (!data) return { title: "Page introuvable", robots: { index: false, follow: false } };
  const { page, identity, indexable } = data;
  // Ville principale seulement (titre court) : les autres communes ont leur propre page.
  const city = identity.mainCities[0] ?? identity.city;
  const title = `${page.metaTitle}${city ? ` à ${city}` : ""} | ${identity.name}`;
  return {
    title: { absolute: title },
    description: page.metaDescription,
    alternates: { canonical: servicePath(page) },
    robots: indexable ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: { type: "website", locale: "fr_FR", siteName: identity.name, title, description: page.metaDescription, url: servicePath(page) },
  };
}

export default async function ServicePageView({ params }: Props) {
  const data = await loadPage((await params).slug);
  if (!data) notFound();
  const { page, identity, siteUrl, offered, site, autoReply } = data;
  const form = await prepareDemandeForm("site-prestation");
  const communes = publishedCommunes(site);
  const others = offeredServicePages(offered).filter((p) => p.slug !== page.slug);
  const photo = photoForService(page.service);
  const where = mainCitiesLabel(identity);
  const crumbs: Crumb[] = [
    { name: "Accueil", path: "/" },
    { name: page.shortName, path: servicePath(page) },
  ];
  const provider = businessEntityJsonLd(identity, siteUrl);
  const jsonLd: Array<Record<string, unknown>> = [
    {
      "@context": "https://schema.org",
      "@type": "Service",
      name: page.h1,
      serviceType: "Lavage de vitres",
      url: `${siteUrl}${servicePath(page)}`,
      description: page.metaDescription,
      provider,
      ...(communes.length > 0 ? { areaServed: communes.map((c) => ({ "@type": "City", name: c.name })) } : {}),
    },
    breadcrumbJsonLd(crumbs, siteUrl),
  ];
  const faqLd = faqJsonLd(page.faq);
  if (faqLd) jsonLd.push(faqLd);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />

      <section className="site-hero">
        <div className="site-container grid items-start gap-10 py-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14 lg:py-16">
          <div className="space-y-6 lg:pt-2">
            <Breadcrumbs items={crumbs} />
            <p className="site-eyebrow">{where ? `${page.shortName} · ${where}` : page.shortName}</p>
            <h1 className="site-h1">{page.h1}</h1>
            <span className="site-vein" aria-hidden="true" />
            <p className="max-w-xl text-lg leading-relaxed text-[#3C4956]">{page.intro}</p>
            <CheckList items={page.included} />
          </div>
          <QuoteCard
            mode="vitres"
            form={form}
            identity={identity}
            offered={offered}
            defaultPlace={page.places.length === 1 ? page.places[0] : undefined}
            defaultService={page.service}
          />
        </div>
      </section>

      <section className="site-section" aria-labelledby="titre-prix">
        <div className="site-container">
          <div className="max-w-2xl space-y-4">
            <p className="site-eyebrow">Votre devis</p>
            <h2 id="titre-prix" className="site-h2">
              Ce qui fait le prix
            </h2>
            <p className="text-lg text-[#3C4956]">
              Pas de tarif au hasard : le devis est établi à partir de vos réponses et de vos photos, puis vérifié par notre
              équipe avant de vous être envoyé. Voici ce qui le fait varier.
            </p>
          </div>
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {page.priceFactors.map((f) => (
              <article key={f.title} className="site-card p-6">
                <h3 className="font-display text-lg font-semibold">{f.title}</h3>
                <p className="mt-2 leading-relaxed text-[#3C4956]">{f.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="site-section site-band" aria-labelledby="titre-fonctionnement">
        {photo ? (
          // Photo de la prestation à gauche, étapes empilées à droite (photo au-dessus sur mobile).
          <div className="site-container grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
            <PhotoFrame photo={photo} className="site-photo-feature aspect-[4/3]" sizes={FEATURE_SIZES} />
            <div>
              <h2 id="titre-fonctionnement" className="site-h2">
                Comment ça se passe
              </h2>
              <ol className="mt-8 space-y-7">
                {howItWorks(autoReply).map((step, i) => (
                  <li key={step.title} className="grid grid-cols-[3rem_1fr] gap-x-5">
                    <span className="site-step self-start pt-1" aria-hidden="true">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <div className="space-y-2">
                      <h3 className="font-display text-lg font-semibold">{step.title}</h3>
                      <p className="leading-relaxed text-[#3C4956]">{step.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        ) : (
          <div className="site-container">
            <h2 id="titre-fonctionnement" className="site-h2 max-w-2xl">
              Comment ça se passe
            </h2>
            <ol className="mt-10 grid gap-8 md:grid-cols-3">
              {howItWorks(autoReply).map((step, i) => (
                <li key={step.title} className="space-y-3">
                  <span className="site-step" aria-hidden="true">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <h3 className="font-display text-lg font-semibold">{step.title}</h3>
                  <p className="leading-relaxed text-[#3C4956]">{step.text}</p>
                </li>
              ))}
            </ol>
          </div>
        )}
      </section>

      {communes.length > 0 ? (
        <section className="site-section" aria-labelledby="titre-communes">
          <div className="site-container space-y-6">
            <h2 id="titre-communes" className="font-display text-2xl font-semibold">
              Où nous intervenons
            </h2>
            <ul className="flex flex-wrap gap-2">
              {communes.map((c) => (
                <li key={c.citycode}>
                  <Link href={communePath(c)} className="site-choice no-underline hover:border-[#1C2B3A]">
                    {c.name}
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

      <FaqSection title="Vos questions" items={page.faq} />

      {others.length > 0 ? (
        <section className="site-section" aria-labelledby="titre-autres">
          <div className="site-container space-y-6">
            <h2 id="titre-autres" className="font-display text-2xl font-semibold">
              Nos autres prestations
            </h2>
            <ul className="flex flex-wrap gap-4">
              {others.map((p) => (
                <li key={p.slug}>
                  <Link href={servicePath(p)} className="site-link-arrow">
                    {p.h1}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      <CallToAction identity={identity} />
    </>
  );
}
