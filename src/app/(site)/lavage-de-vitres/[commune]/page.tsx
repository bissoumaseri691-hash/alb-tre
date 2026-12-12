import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { QuoteCard } from "@/components/site/quote-card";
import { Breadcrumbs, CallToAction, CheckList, FaqSection, breadcrumbJsonLd, type Crumb } from "@/components/site/sections";
import { CARD_SIZES_HALF, CARD_SIZES_THIRD, PhotoFrame } from "@/components/site/site-photo";
import type { CommuneContent } from "@/content/communes";
import { photosForCards } from "@/content/photos";
import { offeredServicePages } from "@/content/services";
import { TaxCreditTicket } from "@/components/site/tax-credit-ticket";
import { HOME_FAQ, TAX_CREDIT_PATH } from "@/content/site";
import { offeredWindowPlaces } from "@/lib/domain";
import { ZONE_PATH, communePath, findPublishedCommune, nearbyCommunes, publishedCommunes } from "@/lib/site/communes";
import { businessEntityJsonLd, faqJsonLd, serializeJsonLd } from "@/lib/site/identity";
import { prepareDemandeForm } from "@/lib/site/form";
import { loadSiteContext, loadSiteOffers, loadSitePrices } from "@/lib/site/load";
import { PRICES_PATH, communePriceFaq, euros, type PublicPrices } from "@/lib/site/prices";

/**
 * Page « Nettoyage de vitres à {commune} ». Publiée seulement pour une commune du réglage
 * `site.secteurs` qui a un texte propre (src/content/communes.ts), et tant qu'une prestation de
 * vitres est proposée. Les prix (section et question « Combien coûte… ») viennent du moteur, les
 * mêmes dans toute la zone, et seulement quand la page Tarifs est publiée.
 */
type Props = { params: Promise<{ commune: string }> };

async function loadPage(slug: string) {
  const context = await loadSiteContext();
  if (offeredWindowPlaces(context.offered).length === 0) return null;
  const found = findPublishedCommune(context.site, slug);
  if (!found) return null;
  const [prices, offers] = await Promise.all([loadSitePrices(), loadSiteOffers()]);
  return { ...context, ...found, prices, offers };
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
  const { commune, sector, identity, siteUrl, offered, site, prices, offers } = page;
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
  const priceQuestion = prices ? communePriceFaq(prices, commune.inName) : null;
  const faq = [...(priceQuestion ? [priceQuestion] : []), ...commune.faq, HOME_FAQ[0]];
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

      {prices?.particuliers ? <CommunePrices commune={commune} prices={prices} taxCredit={offers.taxCredit !== null} /> : null}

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

const underline = "font-semibold text-[#1C2B3A] underline decoration-[#C9A46B] decoration-2 underline-offset-4";

/**
 * Prix sur la page d'une commune : la grille des particuliers (TTC en gros, hors taxes dessous) et
 * le cas mis en avant du crédit d'impôt, détaché et plus petit (arrêté du 17 mars 2015, art. 5).
 */
function CommunePrices({ commune, prices, taxCredit }: { commune: CommuneContent; prices: PublicPrices; taxCredit: boolean }) {
  const table = prices.particuliers;
  if (!table) return null;
  const ttc = table.vatRateBp !== null;
  const featured = prices.taxCredit?.featured ?? null;
  return (
    <section className="site-section" aria-labelledby="titre-prix">
      <div className="site-container">
        <div className="max-w-2xl space-y-4">
          <p className="site-eyebrow">Tarifs</p>
          <h2 id="titre-prix" className="site-h2">
            Prix du nettoyage de vitres {commune.inName}
          </h2>
          <p className="text-lg leading-relaxed text-[#3C4956]">
            Les mêmes prix que dans toute notre zone{prices.travel.length === 0 ? ", sans frais de déplacement" : ""}. Par vitre, intérieur et extérieur.
          </p>
        </div>
        <div className="mt-10 grid items-start gap-8 lg:grid-cols-2">
          <div className="site-card p-6 sm:p-8">
            <dl className="divide-y divide-[#E4DED3] text-lg">
              {table.rows.map((row) => (
                <div key={row.item} className="flex items-baseline justify-between gap-4 py-3">
                  <dt>{row.label}</dt>
                  <dd className="whitespace-nowrap text-right font-semibold text-[#1C2B3A]">
                    {euros(row.cents)}
                    {ttc ? <span className="ml-1 text-sm font-semibold text-[#5B6670]">TTC</span> : null}
                    {ttc ? <span className="block text-sm font-normal text-[#5B6670]">{euros(row.htCents)} HT</span> : null}
                  </dd>
                </div>
              ))}
              <div className="flex items-baseline justify-between gap-4 py-3 text-[#5B6670]">
                <dt>Minimum par passage</dt>
                <dd className="whitespace-nowrap text-right font-semibold">
                  {euros(table.minimumCents)}
                  {ttc ? " TTC" : ""}
                </dd>
              </div>
            </dl>
            {!ttc ? <p className="mt-3 text-sm text-[#5B6670]">{table.taxLabel}</p> : null}
          </div>
          <div className="space-y-5">
            {featured ? <TaxCreditTicket example={featured} /> : null}
            <p className="leading-relaxed text-[#3C4956]">Votre devis gratuit donne le prix exact de vos vitres, avant toute intervention.</p>
            <p className="flex flex-wrap gap-x-6 gap-y-2">
              <Link href={PRICES_PATH} className={underline}>
                Tous nos tarifs
              </Link>
              {taxCredit ? (
                <Link href={TAX_CREDIT_PATH} className={underline}>
                  Le crédit d&apos;impôt expliqué
                </Link>
              ) : null}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
