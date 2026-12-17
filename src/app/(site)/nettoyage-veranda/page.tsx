import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { QuoteCard } from "@/components/site/quote-card";
import { Breadcrumbs, CallToAction, CheckList, FaqSection, breadcrumbJsonLd, type Crumb } from "@/components/site/sections";
import { TaxCreditTicket } from "@/components/site/tax-credit-ticket";
import { TAX_CREDIT_PATH } from "@/content/site";
import { VERANDA_PAGE, VERANDA_PATH, verandaFaq, verandaPagePublished, type VerandaPriceFacts } from "@/content/veranda";
import { communePath, publishedCommunes } from "@/lib/site/communes";
import { prepareDemandeForm } from "@/lib/site/form";
import { businessEntityJsonLd, faqJsonLd, mainCitiesLabel, serializeJsonLd, type SiteIdentity } from "@/lib/site/identity";
import { loadSiteContext, loadSiteOffers, loadSitePrices } from "@/lib/site/load";
import { WINDOW_VERANDA_M2 } from "@/lib/domain";
import { PRICES_PATH, euros, verandaTaxCreditExample, type PublicPrices } from "@/lib/site/prices";
import { metaDescription } from "@/lib/site/seo";

/**
 * Page « Nettoyage de véranda » : publiée pour une société de vitres qui lave les vitres des
 * particuliers. Le forfait et le crédit d'impôt viennent du moteur de prix (`publicPrices`) ; sans
 * forfait réglé (véranda « sur visite ») ou sans page Tarifs, la page parle de devis, sans montant.
 * Le prix facturé reste le plus gros chiffre, le crédit d'impôt est dit à part, en plus petit
 * (arrêté du 17 mars 2015, art. 5).
 */
async function loadPage() {
  const context = await loadSiteContext();
  if (!verandaPagePublished(context.offered)) return null;
  const [offers, prices] = await Promise.all([loadSiteOffers(), loadSitePrices()]);
  return { ...context, offers, prices };
}

/** Forfait véranda tel que le moteur le chiffre ; null : pas de forfait public. */
function verandaPrice(prices: PublicPrices | null): (VerandaPriceFacts & { cents: number }) | null {
  const table = prices?.particuliers ?? null;
  const walls = table?.verandas.find((v) => v.kind === "parois");
  if (!table || !walls) return null;
  const example = verandaTaxCreditExample(prices?.taxCredit ?? null);
  return {
    cents: walls.cents,
    price: euros(walls.cents),
    priceHt: table.vatRateBp !== null ? euros(walls.htCents) : null,
    roofs: table.verandas.filter((v) => v.kind !== "parois").map((v) => ({ label: v.label, price: euros(v.cents) })),
    after: example ? euros(example.afterCents) : null,
  };
}

/** « à Fontainebleau » : la première ville des secteurs, sinon la ville de référence. */
function inMainCity(identity: SiteIdentity): string {
  const city = identity.mainCities[0] ?? identity.city;
  return city ? ` à ${city}` : "";
}

export async function generateMetadata(): Promise<Metadata> {
  const page = await loadPage();
  if (!page) return { title: "Page introuvable", robots: { index: false, follow: false } };
  const { identity, indexable, prices } = page;
  const where = mainCitiesLabel(identity);
  const price = verandaPrice(prices);
  const title = `Nettoyage de véranda${inMainCity(identity)} | ${identity.name}`;
  const description = metaDescription([
    [
      `Nettoyage de véranda${where ? ` à ${where}` : ""} : vitres lavées dedans et dehors, toit en option s'il est accessible.`,
      `Nettoyage de véranda${inMainCity(identity)} : vitres lavées dedans et dehors.`,
    ],
    price ? [`Forfait ${price.price}${price.priceHt ? " TTC" : ""}${price.after ? `, ${price.after} après crédit d'impôt` : ""}.`, `Forfait ${price.price}${price.priceHt ? " TTC" : ""}.`] : [],
    ["Devis gratuit."],
  ]);
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: VERANDA_PATH },
    robots: indexable ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: { type: "website", locale: "fr_FR", siteName: identity.name, title, description, url: VERANDA_PATH },
  };
}

const underline = "font-semibold text-[#1C2B3A] underline decoration-[#C9A46B] decoration-2 underline-offset-4";

export default async function VerandaPage() {
  const page = await loadPage();
  if (!page) notFound();
  const { identity, siteUrl, offered, offers, prices, site } = page;
  const form = await prepareDemandeForm("site-veranda");
  const copy = VERANDA_PAGE;
  const price = verandaPrice(prices);
  const example = verandaTaxCreditExample(prices?.taxCredit ?? null);
  const faq = verandaFaq(price, offers.taxCredit !== null);
  const communes = publishedCommunes(site);
  const city = identity.mainCities[0] ?? identity.city;
  const crumbs: Crumb[] = [
    { name: "Accueil", path: "/" },
    { name: "Nettoyage de véranda", path: VERANDA_PATH },
  ];
  const service: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Service",
    name: `Nettoyage de véranda${inMainCity(identity)}`,
    serviceType: "Nettoyage de véranda",
    url: `${siteUrl}${VERANDA_PATH}`,
    description: copy.lead,
    provider: businessEntityJsonLd(identity, siteUrl),
  };
  if (identity.areaCenter && identity.radiusKm) {
    service.areaServed = {
      "@type": "GeoCircle",
      geoMidpoint: { "@type": "GeoCoordinates", latitude: identity.areaCenter.lat, longitude: identity.areaCenter.lng },
      geoRadius: identity.radiusKm * 1000,
    };
  }
  if (price) service.offers = { "@type": "Offer", name: "Forfait véranda sans le toit", price: (price.cents / 100).toFixed(2), priceCurrency: "EUR" };
  const jsonLd = [service, breadcrumbJsonLd(crumbs, siteUrl), faqJsonLd(faq)].filter(Boolean);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />

      <section className="site-hero">
        <div className="site-container grid items-start gap-10 py-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14 lg:py-16">
          <div className="space-y-6 lg:pt-2">
            <Breadcrumbs items={crumbs} />
            <h1 className="site-h1">Nettoyage de véranda{city ? ` à ${city} et alentours` : ""}</h1>
            <span className="site-vein" aria-hidden="true" />
            <p className="max-w-xl text-lg leading-relaxed text-[#3C4956]">{copy.lead}</p>
            {example ? (
              <TaxCreditTicket example={example} />
            ) : price ? (
              <p className="max-w-xl text-lg text-[#3C4956]">
                Forfait véranda, sans le toit : <strong className="font-semibold text-[#1C2B3A]">{price.price}</strong>
                {price.priceHt ? " TTC" : ""}
              </p>
            ) : null}
          </div>
          <QuoteCard mode="vitres" form={form} identity={identity} offered={offered} />
        </div>
      </section>

      <section className="site-section" aria-labelledby="titre-forfait">
        <div className="site-container grid gap-10 lg:grid-cols-2">
          <div className="space-y-4">
            <h2 id="titre-forfait" className="site-h2">
              {copy.included.title}
            </h2>
            <p className="leading-relaxed text-[#3C4956]">{copy.included.note}</p>
          </div>
          <CheckList items={copy.included.items} />
        </div>
      </section>

      <section className="site-section site-band" aria-labelledby="titre-prix">
        <div className="site-container">
          <h2 id="titre-prix" className="site-h2">
            {copy.price.title}
          </h2>
          <div className={`mt-10 grid gap-10 ${price ? "lg:grid-cols-[minmax(0,22rem)_1fr]" : "max-w-3xl"}`}>
            {price ? (
              <div className="site-card flex flex-col p-6">
                <h3 className="font-display text-lg font-semibold">Forfait véranda, sans le toit</h3>
                <p className="text-sm text-[#5B6670]">Jusqu&apos;à {WINDOW_VERANDA_M2.parois} m², intérieur et extérieur, passage unique</p>
                <p className="mt-5 font-display text-4xl font-semibold text-[#1C2B3A]">
                  {price.price}
                  {price.priceHt ? <span className="ml-1.5 font-sans text-sm font-semibold text-[#5B6670]">TTC</span> : null}
                </p>
                {price.priceHt ? <p className="text-sm text-[#5B6670]">soit {price.priceHt} hors taxes</p> : null}
                {example ? (
                  <dl className="mt-5 space-y-1.5 border-t border-[#E4DDD0] pt-4 text-[0.98rem] text-[#3C4956]">
                    <div className="flex items-baseline justify-between gap-4">
                      <dt>Crédit d&apos;impôt de 50&nbsp;%</dt>
                      <dd className="whitespace-nowrap">− {euros(example.creditCents)}</dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-4 font-semibold text-[#1C2B3A]">
                      <dt>À votre charge</dt>
                      <dd className="whitespace-nowrap text-lg">{euros(example.afterCents)}</dd>
                    </div>
                  </dl>
                ) : null}
                {price.roofs.length > 0 ? (
                  <dl className="mt-5 space-y-2 border-t border-[#E4DDD0] pt-4 text-[0.98rem] text-[#3C4956]">
                    {price.roofs.map((r) => (
                      <div key={r.label} className="flex items-baseline justify-between gap-4">
                        <dt>{r.label}</dt>
                        <dd className="whitespace-nowrap font-semibold text-[#1C2B3A]">
                          {r.price}
                          {price.priceHt ? " TTC" : ""}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
              </div>
            ) : null}
            <div className="space-y-4 text-[1.02rem] leading-relaxed text-[#3C4956]">
              {(price ? copy.price.points : [copy.price.onQuote, copy.price.points[2]]).map((point) => (
                <p key={point}>{point}</p>
              ))}
              <p className="flex flex-wrap gap-x-6 gap-y-2 pt-2">
                {prices ? (
                  <Link href={PRICES_PATH} className={underline}>
                    Voir tous nos tarifs
                  </Link>
                ) : null}
                {offers.taxCredit ? (
                  <Link href={TAX_CREDIT_PATH} className={underline}>
                    Le crédit d&apos;impôt expliqué
                  </Link>
                ) : null}
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="site-section" aria-labelledby="titre-salissures">
        <div className="site-container">
          <div className="max-w-2xl space-y-3">
            <h2 id="titre-salissures" className="site-h2">
              {copy.dirt.title}
            </h2>
            <p className="text-lg text-[#3C4956]">{copy.dirt.intro}</p>
          </div>
          <dl className="mt-10 grid gap-x-10 gap-y-8 md:grid-cols-3">
            {copy.dirt.points.map((point) => (
              <div key={point.title}>
                <dt className="font-display text-lg font-semibold">{point.title}</dt>
                <dd className="mt-1.5 leading-relaxed text-[#3C4956]">{point.text}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <FaqSection title={copy.faqTitle} items={faq} />

      {communes.length > 0 ? (
        <section className="site-section site-band" aria-labelledby="titre-zone">
          <div className="site-container">
            <h2 id="titre-zone" className="site-h2">
              {copy.areaTitle}
            </h2>
            <p className="mt-4 max-w-2xl text-lg leading-relaxed text-[#3C4956]">
              {city && identity.radiusKm
                ? `Autour de ${city}, dans un rayon de ${identity.radiusKm} km : toutes les communes de ce rayon sont desservies. Celles-ci ont leur page.`
                : "Toutes les communes de notre zone sont desservies. Celles-ci ont leur page."}
            </p>
            <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-3">
              {communes.map((c) => (
                <li key={c.citycode}>
                  <Link href={communePath(c)} className={underline}>
                    {c.name}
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
