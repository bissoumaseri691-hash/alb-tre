import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { QuoteCard } from "@/components/site/quote-card";
import { Breadcrumbs, CallToAction, FaqSection, breadcrumbJsonLd, type Crumb } from "@/components/site/sections";
import { offeredServicePages } from "@/content/services";
import { ZONE_PATH, publishedCommunes } from "@/lib/site/communes";
import { businessEntityJsonLd, faqJsonLd, mainCitiesLabel, serializeJsonLd } from "@/lib/site/identity";
import { prepareDemandeForm } from "@/lib/site/form";
import { loadSiteContext, loadSitePrices } from "@/lib/site/load";
import { PRICES_PATH, euros, pricesFaq, type PublicPriceTable, type PublicPrices } from "@/lib/site/prices";

/**
 * Page « Tarifs » : publiée seulement si le dirigeant l'a activée (Réglages > Site et prestations)
 * et que la grille des particuliers est réglée. Chaque montant vient de la grille ou du moteur de
 * prix (`publicPrices`), jamais du code ni de l'IA.
 */
async function loadPage() {
  const [context, prices] = await Promise.all([loadSiteContext(), loadSitePrices()]);
  return prices ? { ...context, prices } : null;
}

function pageTitle(where: string | null): string {
  return where ? `Prix du lavage de vitres à ${where}` : "Prix du lavage de vitres";
}

/** Description pour les moteurs : les premiers prix de la grille, 160 caractères au plus. */
function pageDescription(prices: PublicPrices, where: string | null): string {
  const rows = prices.particuliers?.rows ?? [];
  const head = `Tarifs du lavage de vitres${where ? ` à ${where}` : ""} : `;
  const tail = ". Exemples chiffrés, devis gratuit.";
  for (let n = Math.min(3, rows.length); n >= 1; n--) {
    const list = rows
      .slice(0, n)
      .map((r, i) => `${i === 0 ? "dès " : ""}${euros(r.cents)} ${ARTICLE_SINGULAR[r.item] ?? r.label.toLowerCase()}`)
      .join(", ");
    const text = `${head}${list}${tail}`;
    if (text.length <= 160) return text;
  }
  return `${head.trim().replace(/ :$/, "")}. Exemples chiffrés, devis gratuit.`;
}

/** « la fenêtre », « la baie vitrée »… (libellés au singulier pour les phrases). */
const ARTICLE_SINGULAR: Record<string, string> = {
  fenetres: "la fenêtre",
  portesFenetres: "la porte-fenêtre",
  baies: "la baie vitrée",
  fenetresToit: "la fenêtre de toit",
  vitrines: "la vitrine",
  portesVitrees: "la porte vitrée",
};

/** Prix décimal schema.org (« 10.00 ») depuis des centimes entiers, sans flottant. */
function schemaPrice(cents: number): string {
  return `${Math.trunc(cents / 100)}.${String(Math.abs(cents % 100)).padStart(2, "0")}`;
}

export async function generateMetadata(): Promise<Metadata> {
  const page = await loadPage();
  if (!page) return { title: "Page introuvable", robots: { index: false, follow: false } };
  const { identity, indexable, prices } = page;
  const where = mainCitiesLabel(identity);
  const title = `${pageTitle(where)} | ${identity.name}`;
  const description = pageDescription(prices, where);
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: PRICES_PATH },
    robots: indexable ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: { type: "website", locale: "fr_FR", siteName: identity.name, title, description, url: PRICES_PATH },
  };
}

function PriceTable({ table, title, id }: { table: PublicPriceTable; title: string; id: string }) {
  return (
    <article className="site-card p-6 sm:p-8" aria-labelledby={id}>
      <h3 id={id} className="font-display text-xl font-semibold">
        {title}
      </h3>
      <p className="mt-1 text-sm text-[#5B6670]">Prix par vitre, intérieur et extérieur · {table.taxLabel}</p>
      <dl className="mt-5 divide-y divide-[#E4DED3]">
        {table.rows.map((row) => (
          <div key={row.item} className="flex items-baseline justify-between gap-4 py-3">
            <dt>{row.label}</dt>
            <dd className="font-display text-lg font-semibold text-[#1C2B3A]">{euros(row.cents)}</dd>
          </div>
        ))}
        {table.verandaCents !== null ? (
          <div className="flex items-baseline justify-between gap-4 py-3">
            <dt>Véranda (forfait)</dt>
            <dd className="font-display text-lg font-semibold text-[#1C2B3A]">{euros(table.verandaCents)}</dd>
          </div>
        ) : null}
      </dl>
      <p className="mt-4 font-semibold text-[#3C4956]">Minimum par passage : {euros(table.minimumCents)}</p>
    </article>
  );
}

export default async function PricesPage() {
  const page = await loadPage();
  if (!page) notFound();
  const { identity, siteUrl, offered, site, prices } = page;
  const form = await prepareDemandeForm("site-tarifs");
  const where = mainCitiesLabel(identity);
  const communes = publishedCommunes(site);
  const services = offeredServicePages(offered);
  const faq = pricesFaq(prices, where);
  const crumbs: Crumb[] = [
    { name: "Accueil", path: "/" },
    { name: "Tarifs", path: PRICES_PATH },
  ];
  const offers = [prices.particuliers, prices.pros].flatMap((table) =>
    table
      ? table.rows.map((row) => ({
          "@type": "Offer",
          name: `${row.label} (${table.audience === "particuliers" ? "particuliers" : "commerces et bureaux"})`,
          priceSpecification: {
            "@type": "UnitPriceSpecification",
            price: schemaPrice(row.cents),
            priceCurrency: "EUR",
            unitText: "vitre, intérieur et extérieur",
            valueAddedTaxIncluded: table.taxLabel !== "HT",
          },
        }))
      : [],
  );
  const jsonLd: Array<Record<string, unknown>> = [
    {
      "@context": "https://schema.org",
      "@type": "Service",
      name: pageTitle(where),
      serviceType: "Lavage de vitres",
      url: `${siteUrl}${PRICES_PATH}`,
      provider: businessEntityJsonLd(identity, siteUrl),
      ...(communes.length > 0 ? { areaServed: communes.map((c) => ({ "@type": "City", name: c.name })) } : {}),
      hasOfferCatalog: { "@type": "OfferCatalog", name: "Tarifs du lavage de vitres", itemListElement: offers },
    },
    breadcrumbJsonLd(crumbs, siteUrl),
  ];
  const faqLd = faqJsonLd(faq);
  if (faqLd) jsonLd.push(faqLd);
  const from = prices.windowFromCents;

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />

      <section className="site-hero">
        <div className="site-container grid items-start gap-10 py-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14 lg:py-16">
          <div className="space-y-6 lg:pt-2">
            <Breadcrumbs items={crumbs} />
            <p className="site-eyebrow">{where ? `Tarifs · ${where}` : "Tarifs"}</p>
            <h1 className="site-h1">{pageTitle(where)}</h1>
            <span className="site-vein" aria-hidden="true" />
            <p className="max-w-xl text-lg leading-relaxed text-[#3C4956]">
              {from !== null ? `Dès ${euros(from)} la fenêtre, intérieur et extérieur. ` : ""}
              Ces prix sont ceux de la grille qui sert à établir nos devis : le vôtre est calculé à partir du nombre et du type de vitres,
              puis vérifié par notre équipe avant de vous être envoyé.
            </p>
            <p className="max-w-xl text-[#3C4956]">
              {prices.vatFranchise ? "TVA non applicable (art. 293 B du CGI) : le prix affiché est le prix payé." : "Prix TTC pour les particuliers, HT pour les professionnels."}
            </p>
          </div>
          <QuoteCard mode="vitres" form={form} identity={identity} offered={offered} />
        </div>
      </section>

      <section className="site-section" aria-labelledby="titre-grille">
        <div className="site-container">
          <div className="max-w-2xl space-y-4">
            <p className="site-eyebrow">Nos prix</p>
            <h2 id="titre-grille" className="site-h2">
              Le prix de chaque vitre
            </h2>
          </div>
          <div className={`mt-10 grid gap-5 ${prices.pros ? "lg:grid-cols-2" : "max-w-xl"}`}>
            {prices.particuliers ? <PriceTable table={prices.particuliers} title="Particuliers : maisons et appartements" id="titre-particuliers" /> : null}
            {prices.pros ? <PriceTable table={prices.pros} title="Commerces et bureaux" id="titre-pros" /> : null}
          </div>
          {offered.includes("vitres_copropriete") ? (
            <p className="mt-6 text-[#3C4956]">Copropriétés : prix établi sur devis, selon le nombre d&apos;entrées et de paliers.</p>
          ) : null}
        </div>
      </section>

      {prices.examples.length > 0 ? (
        <section className="site-section site-band" aria-labelledby="titre-exemples">
          <div className="site-container">
            <div className="max-w-2xl space-y-4">
              <p className="site-eyebrow">Exemples</p>
              <h2 id="titre-exemples" className="site-h2">
                Combien pour chez vous ?
              </h2>
              <p className="text-lg text-[#3C4956]">
                Cas courants, calculés avec notre grille{prices.travel.length > 0 ? ", hors frais de déplacement" : ""}.
              </p>
            </div>
            <ul className="mt-10 grid gap-5 md:grid-cols-3">
              {prices.examples.map((ex) => (
                <li key={ex.title} className="site-card flex flex-col p-6">
                  <p className="leading-relaxed text-[#3C4956]">{ex.title}</p>
                  <p className="mt-4 font-display text-3xl font-semibold text-[#1C2B3A]">{euros(ex.oneOffCents)}</p>
                  <p className="text-sm text-[#5B6670]">pour un passage · {ex.taxLabel}</p>
                  {ex.regular ? (
                    <p className="mt-3 font-semibold text-[#3C4956]">
                      {euros(ex.regular.cents)} par passage {ex.regular.label}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      <section className="site-section" aria-labelledby="titre-variations">
        <div className="site-container grid gap-10 lg:grid-cols-2">
          <div className="space-y-4">
            <h2 id="titre-variations" className="site-h2">
              Ce qui fait varier le prix
            </h2>
            <ul className="space-y-3 text-[#3C4956]">
              {prices.formulas.length > 0 ? (
                <li>
                  Passage régulier : {prices.formulas.map((f) => `${f.discountLabel} ${FREQUENCY_TEXT[f.frequency]}`).join(", ")}, sur le prix de chaque passage.
                </li>
              ) : null}
              {prices.adjustments.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </div>
          {prices.travel.length > 0 ? (
            <div className="space-y-4">
              <h2 className="font-display text-2xl font-semibold">Déplacement</h2>
              <dl className="divide-y divide-[#E4DED3]">
                {prices.travel.map((t) => (
                  <div key={t.label} className="flex items-baseline justify-between gap-4 py-3">
                    <dt>{t.label}</dt>
                    <dd className="font-semibold">{t.cents === 0 ? "offert" : euros(t.cents)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}
        </div>
        <div className="site-container mt-10 flex flex-wrap gap-4">
          {services.map((s) => (
            <Link key={s.slug} href={`/prestations/${s.slug}`} className="site-link-arrow">
              {s.h1}
            </Link>
          ))}
          {communes.length > 0 ? (
            <Link href={ZONE_PATH} className="site-link-arrow">
              Notre zone d&apos;intervention
            </Link>
          ) : null}
        </div>
      </section>

      <FaqSection title="Vos questions sur les prix" items={faq} />

      <CallToAction identity={identity} />
    </>
  );
}

const FREQUENCY_TEXT = { semestriel: "2 fois par an", trimestriel: "tous les 3 mois", mensuel: "tous les mois" } as const;
