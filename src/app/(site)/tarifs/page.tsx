import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { QuoteCard } from "@/components/site/quote-card";
import Link from "next/link";
import { Breadcrumbs, CallToAction, FaqSection, breadcrumbJsonLd, type Crumb } from "@/components/site/sections";
import { TAX_CREDIT_PAGE, TAX_CREDIT_PATH } from "@/content/site";
import { formatPercent } from "@/lib/pricing/money";
import { publishedCommunes } from "@/lib/site/communes";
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

/** Une ligne « libellé … valeur », la même pour les prix, les remises et les suppléments. */
function Row({ label, value, sub, muted = false }: { label: string; value: string; sub?: string; muted?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-3">
      <dt className={muted ? "text-[#5B6670]" : undefined}>{label}</dt>
      <dd className={`whitespace-nowrap text-right font-semibold ${muted ? "text-[#5B6670]" : "text-[#1C2B3A]"}`}>
        {value}
        {sub ? <span className="block text-sm font-normal text-[#5B6670]">{sub}</span> : null}
      </dd>
    </div>
  );
}

function PriceTable({ table, title, id, showTax }: { table: PublicPriceTable; title: string; id: string; showTax: boolean }) {
  return (
    <article className="site-card p-6 sm:p-8" aria-labelledby={id}>
      <h3 id={id} className="font-display text-xl font-semibold">
        {title}
      </h3>
      {showTax ? (
        <p className="mt-1 text-sm text-[#5B6670]">
          {table.vatRateBp !== null ? `Prix TTC, TVA à ${formatPercent(table.vatRateBp)} comprise. Le prix hors taxes est donné dessous.` : table.taxLabel}
        </p>
      ) : null}
      <dl className="mt-3 divide-y divide-[#E4DED3] text-lg">
        {table.rows.map((row) => (
          <Row key={row.item} label={row.label} value={euros(row.cents)} sub={table.vatRateBp !== null ? `${euros(row.htCents)} HT` : undefined} />
        ))}
        {table.verandas.map((v) => (
          <Row key={v.kind} label={v.label} value={euros(v.cents)} sub={table.vatRateBp !== null ? `${euros(v.htCents)} HT` : undefined} />
        ))}
        {table.oneOffMinimumCents !== null ? (
          <>
            <Row label="Minimum par passage régulier" value={euros(table.minimumCents)} muted />
            <Row label="Minimum pour un passage unique" value={euros(table.oneOffMinimumCents)} muted />
          </>
        ) : (
          <Row label="Minimum par passage" value={euros(table.minimumCents)} muted />
        )}
      </dl>
      {table.verandas.length > 0 ? (
        <p className="mt-3 border-t border-[#E4DED3] pt-3 text-sm text-[#5B6670]">
          {table.verandas.some((v) => v.kind !== "parois")
            ? "Toit de véranda : prix confirmé d'après deux photos, si on peut l'atteindre sans risque. Autre taille : sur devis."
            : "Toit de véranda, ou véranda plus grande : sur devis, d'après vos photos."}
        </p>
      ) : null}
    </article>
  );
}

function RowsCard({ title, rows }: { title: string; rows: Array<{ label: string; value: string; note?: string }> }) {
  return (
    <article className="site-card p-6">
      <h3 className="font-display text-lg font-semibold">{title}</h3>
      <dl className="mt-2 divide-y divide-[#E4DED3]">
        {rows.map((r) => (
          <Row key={r.label} label={r.label} value={r.value} sub={r.note} />
        ))}
      </dl>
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
  // Mention de TVA dite une seule fois quand elle est la même pour les deux grilles.
  const sharedTax = !prices.pros || prices.pros.taxLabel === prices.particuliers?.taxLabel ? (prices.particuliers?.taxLabel ?? null) : null;
  const variationCards = [
    prices.formulas.length > 0
      ? { title: prices.formulas.some((f) => f.fromSecond) ? "Passage régulier, dès le 2e passage" : "Passage régulier", rows: prices.formulas.map((f) => ({ label: FREQUENCY_TEXT[f.frequency], value: f.discountLabel })) }
      : null,
    prices.adjustments.length > 0 ? { title: "Selon vos vitres", rows: prices.adjustments } : null,
    prices.travel.length > 0
      ? { title: "Déplacement", rows: prices.travel.map((t) => ({ label: t.label, value: t.cents === 0 ? "offert" : euros(t.cents) })) }
      : null,
  ].filter((card) => card !== null);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />

      <section className="site-hero">
        <div className="site-container grid items-start gap-10 py-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14 lg:py-16">
          <div className="space-y-6 lg:pt-2">
            <Breadcrumbs items={crumbs} />
            <h1 className="site-h1">{pageTitle(where)}</h1>
            <span className="site-vein" aria-hidden="true" />
            {from !== null ? (
              <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-lg text-[#3C4956]">
                <span>Dès</span>
                <span className="font-display text-5xl font-semibold text-[#1C2B3A]">{euros(from)}</span>
                <span>la fenêtre, intérieur et extérieur</span>
              </p>
            ) : null}
            {/* Sur téléphone le formulaire passe avant la grille : un lien mène droit aux prix. */}
            <p>
              <a href="#titre-grille" className="font-semibold text-[#1C2B3A] underline decoration-[#C9A46B] decoration-2 underline-offset-4">
                Voir le détail des tarifs
              </a>
            </p>
            {prices.taxCredit ? (
              <p className="max-w-xl text-[#3C4956]">
                Particuliers : la moitié vous est rendue par le crédit d&apos;impôt.{" "}
                <Link href={TAX_CREDIT_PATH} className="font-semibold whitespace-nowrap text-[#1C2B3A] underline decoration-[#C9A46B] decoration-2 underline-offset-4">
                  Comment ça marche
                </Link>
              </p>
            ) : null}
            <p className="max-w-xl text-lg text-[#3C4956]">Devis gratuit, vérifié par notre équipe avant envoi.</p>
          </div>
          <QuoteCard mode="vitres" form={form} identity={identity} offered={offered} />
        </div>
      </section>

      <section className="site-section" aria-labelledby="titre-grille">
        <div className="site-container">
          <h2 id="titre-grille" className="site-h2 scroll-mt-24">
            Le prix de chaque vitre
          </h2>
          <p className="mt-3 text-[#5B6670]">Intérieur, extérieur et essuyage des cadres et rebords compris{sharedTax ? ` · ${sharedTax}` : ""}</p>
          <div className={`mt-8 grid gap-5 ${prices.pros ? "lg:grid-cols-2" : "max-w-xl"}`}>
            {prices.particuliers ? <PriceTable table={prices.particuliers} title="Particuliers" id="titre-particuliers" showTax={!sharedTax} /> : null}
            {prices.pros ? <PriceTable table={prices.pros} title="Commerces et bureaux" id="titre-pros" showTax={!sharedTax} /> : null}
          </div>
          {offered.includes("vitres_copropriete") ? <p className="mt-5 text-[#5B6670]">Copropriétés : sur devis.</p> : null}
        </div>
      </section>

      {prices.examples.length > 0 ? (
        <section className="site-section site-band" aria-labelledby="titre-exemples">
          <div className="site-container">
            <h2 id="titre-exemples" className="site-h2">
              Combien pour chez vous ?
            </h2>
            {prices.travel.length > 0 ? <p className="mt-3 text-[#5B6670]">Hors déplacement.</p> : null}
            <ul className={`mt-8 grid gap-5 sm:grid-cols-2 ${prices.examples.length > 3 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
              {prices.examples.map((ex) => (
                <li key={ex.title} className="site-card flex flex-col p-6">
                  <h3 className="font-display text-lg font-semibold">{ex.title}</h3>
                  <p className="text-sm text-[#5B6670]">{ex.detail}</p>
                  <p className="mt-4 font-display text-3xl font-semibold text-[#1C2B3A]">{euros(ex.oneOffCents)}</p>
                  {ex.minimumApplied ? <p className="text-sm text-[#5B6670]">Minimum par passage appliqué</p> : null}
                  {ex.regular ? (
                    <p className="mt-1 text-[#3C4956]">
                      ou {euros(ex.regular.cents)} {ex.regular.label}
                      {ex.regular.fromSecond ? " (dès le 2e passage)" : ""}
                    </p>
                  ) : null}
                  {prices.vatFranchise ? null : <p className="mt-1 text-sm text-[#5B6670]">{ex.taxLabel}</p>}
                  {ex.afterTaxCreditCents !== null ? (
                    <p className="mt-3 border-t border-[#E4DDD0] pt-3 text-sm text-[#3C4956]">
                      Après crédit d&apos;impôt de 50&nbsp;% : <strong className="whitespace-nowrap font-semibold text-[#1C2B3A]">{euros(ex.afterTaxCreditCents)}</strong> à votre
                      charge
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {variationCards.length > 0 ? (
        <section className="site-section" aria-labelledby="titre-variations">
          <div className="site-container">
            <h2 id="titre-variations" className="site-h2">
              Ce qui fait varier le prix
            </h2>
            <div className={`mt-8 grid items-start gap-5 md:grid-cols-2 ${variationCards.length > 2 ? "lg:grid-cols-3" : ""}`}>
              {variationCards.map((card) => (
                <RowsCard key={card.title} title={card.title} rows={card.rows} />
              ))}
            </div>
            {prices.particuliers ? (
              <p className="mt-6 text-[#5B6670]">
                Dans tous les cas, le minimum par passage reste dû : <span className="whitespace-nowrap">{euros(prices.particuliers.minimumCents)}</span> pour un particulier
                {prices.pros ? (
                  <>
                    , <span className="whitespace-nowrap">{euros(prices.pros.minimumCents)}</span> pour un commerce ou des bureaux
                    {prices.pros.oneOffMinimumCents !== null ? (
                      <>
                        {" "}
                        (<span className="whitespace-nowrap">{euros(prices.pros.oneOffMinimumCents)}</span> pour un passage unique)
                      </>
                    ) : null}
                  </>
                ) : null}
                .
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      <FaqSection title="Vos questions sur les prix" items={faq} />

      {/* Services à la personne : mention du devis gratuit imposée sur les offres à distance (arrêté du 17 mars 2015, art. 6). */}
      {prices.taxCredit ? (
        <div className="site-container py-8">
          <p className="max-w-3xl text-sm leading-relaxed text-[#5B6670]">{TAX_CREDIT_PAGE.quoteNotice}</p>
        </div>
      ) : null}

      <CallToAction identity={identity} />
    </>
  );
}

const FREQUENCY_TEXT = { semestriel: "2 fois par an", trimestriel: "Tous les 3 mois", mensuel: "Tous les mois" } as const;
