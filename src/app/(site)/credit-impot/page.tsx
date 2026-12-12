import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { QuoteCard } from "@/components/site/quote-card";
import { Breadcrumbs, CallToAction, CheckList, FaqSection, breadcrumbJsonLd, type Crumb } from "@/components/site/sections";
import { TaxCreditTicket } from "@/components/site/tax-credit-ticket";
import { TAX_CREDIT_PAGE, TAX_CREDIT_PATH, siteTheme, taxCreditFaq, taxCreditPartner, taxCreditWays } from "@/content/site";
import { prepareDemandeForm } from "@/lib/site/form";
import { faqJsonLd, mainCitiesLabel, serializeJsonLd } from "@/lib/site/identity";
import { loadSiteContext, loadSiteOffers, loadSitePrices } from "@/lib/site/load";
import { PRICES_PATH, euros } from "@/lib/site/prices";
import { metaDescription } from "@/lib/site/seo";

/**
 * Page « Crédit d'impôt » : publiée seulement si le crédit d'impôt « services à la personne » est
 * activé avec son numéro de déclaration (Réglages > Devis), pour une société de vitres. Le nom de
 * la coopérative, son numéro et l'avance immédiate viennent des réglages ; chaque montant vient du
 * moteur de prix (`publicPrices`). Le prix facturé reste le plus gros chiffre, le crédit d'impôt est
 * dit à côté, en plus petit (arrêté du 17 mars 2015, art. 5).
 */
async function loadPage() {
  const context = await loadSiteContext();
  if (siteTheme(context.offered) !== "vitres") return null;
  const [offers, prices] = await Promise.all([loadSiteOffers(), loadSitePrices()]);
  return offers.taxCredit ? { ...context, offers, taxCredit: offers.taxCredit, prices } : null;
}

export async function generateMetadata(): Promise<Metadata> {
  const page = await loadPage();
  if (!page) return { title: "Page introuvable", robots: { index: false, follow: false } };
  const { identity, indexable } = page;
  const where = mainCitiesLabel(identity);
  // Titre court (60 caractères au plus) : Google coupe au-delà ; les villes sont dans la description.
  const title = `Crédit d'impôt de 50 % pour le nettoyage de vitres | ${identity.name}`;
  const description = metaDescription([
    [
      `Lavage de vitres à domicile${where ? ` à ${where}` : ""} : 50 % de crédit d'impôt pour les particuliers, imposables ou non.`,
      "Lavage de vitres à domicile : 50 % de crédit d'impôt pour les particuliers, imposables ou non.",
    ],
    page.taxCredit.advance ? ["Avec l'avance immédiate, vous ne réglez que la moitié."] : [],
    ["Conditions, plafonds et exemples chiffrés.", "Conditions et exemples."],
  ]);
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: TAX_CREDIT_PATH },
    robots: indexable ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: { type: "website", locale: "fr_FR", siteName: identity.name, title, description, url: TAX_CREDIT_PATH },
  };
}

const underline = "font-semibold text-[#1C2B3A] underline decoration-[#C9A46B] decoration-2 underline-offset-4";

export default async function TaxCreditPage() {
  const page = await loadPage();
  if (!page) notFound();
  const { identity, siteUrl, offered, offers, taxCredit, prices } = page;
  const form = await prepareDemandeForm("site-credit-impot");
  const copy = TAX_CREDIT_PAGE;
  const facts = { company: identity.name, declaration: taxCredit.declaration, cooperative: taxCredit.cooperative, advance: taxCredit.advance };
  const figures = prices?.taxCredit ?? null;
  const ways = taxCreditWays(facts);
  const partner = taxCreditPartner(facts);
  const faq = taxCreditFaq(facts);
  const vatBp = prices?.particuliers?.vatRateBp ?? null;
  const crumbs: Crumb[] = [
    { name: "Accueil", path: "/" },
    { name: "Crédit d'impôt", path: TAX_CREDIT_PATH },
  ];
  const jsonLd = [breadcrumbJsonLd(crumbs, siteUrl), faqJsonLd(faq)].filter(Boolean);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />

      <section className="site-hero">
        <div className="site-container grid items-start gap-10 py-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14 lg:py-16">
          <div className="space-y-6 lg:pt-2">
            <Breadcrumbs items={crumbs} />
            <h1 className="site-h1">{copy.title}</h1>
            <span className="site-vein" aria-hidden="true" />
            <p className="max-w-xl text-lg leading-relaxed text-[#3C4956]">{copy.lead}</p>
            {figures ? (
              <div className="space-y-3">
                <TaxCreditTicket example={figures.featured} />
                <p className="max-w-xl leading-relaxed text-[#3C4956]">
                  {taxCredit.advance ? "Avec l'avance immédiate de l'Urssaf, vous ne réglez que cette part." : "Vous réglez la facture, puis les impôts vous rendent la moitié."}
                </p>
              </div>
            ) : null}
            {offers.start ? (
              <p className="max-w-xl leading-relaxed text-[#3C4956]">
                <strong className="font-semibold text-[#1C2B3A]">Premières interventions à partir du {offers.start.label}.</strong> Vous pouvez demander votre devis et réserver
                votre créneau dès aujourd&apos;hui.
              </p>
            ) : null}
          </div>
          <QuoteCard mode="vitres" form={form} identity={identity} offered={offered} />
        </div>
      </section>

      {figures ? (
        <section className="site-section" aria-labelledby="titre-chiffres">
          <div className="site-container">
            <div className="max-w-2xl space-y-3">
              <h2 id="titre-chiffres" className="site-h2">
                {copy.figures.title}
              </h2>
              <p className="text-lg text-[#3C4956]">{copy.figures.intro}</p>
            </div>
            <ul className="mt-10 grid gap-5 md:grid-cols-3">
              {figures.examples.map((ex) => (
                <li key={ex.title} className="site-card flex flex-col p-6">
                  <h3 className="font-display text-lg font-semibold">{ex.title}</h3>
                  <p className="text-sm text-[#5B6670]">{ex.detail}</p>
                  <p className="mt-5 text-sm font-semibold text-[#5B6670]">{copy.figures.columns.price}</p>
                  <p className="font-display text-4xl font-semibold text-[#1C2B3A]">
                    {euros(ex.priceCents)}
                    {vatBp !== null ? <span className="ml-1.5 font-sans text-sm font-semibold text-[#5B6670]">TTC</span> : null}
                  </p>
                  {vatBp !== null ? <p className="text-sm text-[#5B6670]">soit {euros(ex.htCents)} hors taxes</p> : null}
                  <dl className="mt-5 space-y-1.5 border-t border-[#E4DDD0] pt-4 text-[0.98rem] text-[#3C4956]">
                    <div className="flex items-baseline justify-between gap-4">
                      <dt>{copy.figures.columns.credit}</dt>
                      <dd className="whitespace-nowrap">− {euros(ex.creditCents)}</dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-4 font-semibold text-[#1C2B3A]">
                      <dt>{copy.figures.columns.rest}</dt>
                      <dd className="whitespace-nowrap text-lg">{euros(ex.afterCents)}</dd>
                    </div>
                  </dl>
                </li>
              ))}
            </ul>
            <p className="mt-6 text-[#5B6670]">
              Passage unique, hors options. Votre devis donne le prix exact de vos vitres.{" "}
              <Link href={PRICES_PATH} className={underline}>
                Voir tous nos tarifs
              </Link>
            </p>
          </div>
        </section>
      ) : null}

      <section className="site-section site-band" aria-labelledby="titre-facons">
        <div className="site-container">
          <h2 id="titre-facons" className="site-h2">
            {ways.length > 1 ? copy.ways.title : ways[0].title}
          </h2>
          <div className={`mt-10 grid gap-5 ${ways.length > 1 ? "lg:grid-cols-2" : "max-w-2xl"}`}>
            {ways.map((way) => (
              <article key={way.title} className="site-card p-6 sm:p-8">
                {ways.length > 1 ? <p className="text-sm font-semibold text-[#5B6670]">{way.title}</p> : null}
                <h3 className="font-display text-2xl font-semibold">{way.promise}</h3>
                <ol className="mt-6 space-y-5">
                  {way.steps.map((step, i) => (
                    <li key={step} className="flex gap-4">
                      <span className="site-step shrink-0" aria-hidden="true">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <p className="leading-relaxed text-[#3C4956]">{step}</p>
                    </li>
                  ))}
                </ol>
                {way.note ? <p className="mt-6 text-sm text-[#5B6670]">{way.note}</p> : null}
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="site-section" aria-labelledby="titre-droit">
        <div className="site-container">
          <h2 id="titre-droit" className="site-h2">
            {copy.who.title}
          </h2>
          <div className="mt-10 grid gap-10 lg:grid-cols-2">
            <div>
              <h3 className="font-display text-xl font-semibold">{copy.who.yesTitle}</h3>
              <div className="mt-5">
                <CheckList items={copy.who.yes} />
              </div>
            </div>
            <div>
              <h3 className="font-display text-xl font-semibold">{copy.who.noTitle}</h3>
              <ul className="mt-5 list-disc space-y-3 pl-5 text-[1.02rem] text-[#3C4956] marker:text-[#8A806F]">
                {copy.who.no.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            </div>
          </div>
          <p className="mt-10 max-w-3xl leading-relaxed text-[#3C4956]">{copy.who.ceiling}</p>
        </div>
      </section>

      <section className="site-section site-band" aria-labelledby="titre-partenaire">
        <div className="site-container">
          <div className="max-w-3xl space-y-4">
            <h2 id="titre-partenaire" className="site-h2">
              {partner.title}
            </h2>
            <p className="text-lg leading-relaxed text-[#3C4956]">{partner.intro}</p>
          </div>
          {partner.points.length > 0 ? (
            <dl className="mt-10 grid gap-x-10 gap-y-8 md:grid-cols-2">
              {partner.points.map((point) => (
                <div key={point.title}>
                  <dt className="font-display text-lg font-semibold">{point.title}</dt>
                  <dd className="mt-1.5 leading-relaxed text-[#3C4956]">{point.text}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          <div className="mt-10 max-w-3xl space-y-3 text-[#3C4956]">
            {partner.notes.map((note) => (
              <p key={note} className="leading-relaxed">
                {note}
              </p>
            ))}
          </div>
          {offers.insured ? (
            <div className="mt-10 max-w-3xl border-t border-[#D6CEBF] pt-8">
              <h3 className="font-display text-xl font-semibold">{copy.insurance.title}</h3>
              <p className="mt-2 leading-relaxed text-[#3C4956]">{copy.insurance.text}</p>
            </div>
          ) : null}
        </div>
      </section>

      <FaqSection title="Vos questions sur le crédit d'impôt" items={faq} />

      <section className="site-section" aria-labelledby="titre-sources">
        <div className="site-container max-w-3xl">
          <h2 id="titre-sources" className="font-display text-xl font-semibold">
            {copy.sourcesTitle}
          </h2>
          <ul className="mt-4 space-y-2">
            {copy.sources.map((source) => (
              <li key={source.url}>
                <a href={source.url} target="_blank" rel="noopener noreferrer" className={underline}>
                  {source.label}
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm text-[#5B6670]">{copy.sourcesChecked}</p>
          <p className="mt-6 text-sm leading-relaxed text-[#5B6670]">{copy.quoteNotice}</p>
        </div>
      </section>

      <CallToAction identity={identity} />
    </>
  );
}
