import type { Metadata } from "next";
import Link from "next/link";
import { LogoMark } from "@/components/site/logo";
import { QuoteCard } from "@/components/site/quote-card";
import { FormulasSection } from "@/components/site/formulas-section";
import { VideoShowcase } from "@/components/site/video-showcase";
import { CallToAction, Check, FaqSection, WhatsAppIcon } from "@/components/site/sections";
import { TaxCreditSection } from "@/components/site/tax-credit-section";
import { TaxCreditTicket } from "@/components/site/tax-credit-ticket";
import { CARD_SIZES_HALF, CARD_SIZES_THIRD, HERO_SIZES, PhotoFrame, ZONE_SIZES } from "@/components/site/site-photo";
import { HOME_PHOTOS, photosForCards } from "@/content/photos";
import { SITE_VIDEOS } from "@/content/videos";
import { FORMULAS_COPY, TAX_CREDIT_PATH, THEME_COPY, heroCommitments, howItWorks, faqFor, siteTheme, visibleGroups, type SiteTheme } from "@/content/site";
import { servicePageFor } from "@/content/services";
import { isWindowPlace, isServiceKey, windowPlacesForService, type WindowPlace } from "@/lib/domain";
import { ZONE_PATH, communePath, sectorsWithPages } from "@/lib/site/communes";
import { faqJsonLd, localBusinessJsonLd, mainCitiesLabel, serializeJsonLd, type SiteIdentity } from "@/lib/site/identity";
import { prepareDemandeForm, preselectedService } from "@/lib/site/form";
import { formulaDiscountScope, preselectedFrequency } from "@/lib/site/formulas";
import { NO_SITE_OFFERS, loadSiteContext, loadSiteOffers, loadSitePrices } from "@/lib/site/load";
import { euros } from "@/lib/site/prices";
import { metaDescription } from "@/lib/site/seo";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

function homeTitle(identity: SiteIdentity, theme: SiteTheme, kind: "headline" | "heroHeadline" = "headline"): string {
  const headline = THEME_COPY[theme][kind];
  const where = mainCitiesLabel(identity);
  return where ? `${headline} à ${where}` : headline;
}

export async function generateMetadata(): Promise<Metadata> {
  const { identity, indexable, offered } = await loadSiteContext();
  const theme = siteTheme(offered);
  const copy = THEME_COPY[theme];
  const where = mainCitiesLabel(identity);
  const title = `${where ? `${copy.searchHeadline} à ${where}` : copy.searchHeadline} | ${identity.name}`;
  const zone = identity.zoneName ? ` (${identity.zoneName})` : identity.department ? ` (${identity.department})` : "";
  const prices = theme === "vitres" ? await loadSitePrices() : null;
  const from = prices?.windowFromCents ?? null;
  const description = metaDescription([
    [`${homeTitle(identity, theme)}${zone} : ${copy.metaServices}.`, `${homeTitle(identity, theme)} : ${copy.metaServices}.`],
    from !== null ? [`Dès ${euros(from)} la fenêtre.`] : [],
    ["Devis gratuit et sans engagement, photos bienvenues.", "Devis gratuit, photos bienvenues.", "Devis gratuit."],
  ]);
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: "/" },
    robots: indexable ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: { type: "website", locale: "fr_FR", siteName: identity.name, title, description, url: "/" },
  };
}

/** Lieu présélectionné : `?lieu=commerce`, ou `?service=…` quand la prestation n'a qu'un lieu. */
function preselectedPlace(params: Record<string, string | string[] | undefined>): WindowPlace | undefined {
  const lieu = Array.isArray(params.lieu) ? params.lieu[0] : params.lieu;
  if (isWindowPlace(lieu)) return lieu;
  const service = preselectedService(params.service);
  if (!isServiceKey(service)) return undefined;
  const places = windowPlacesForService(service);
  return places.length === 1 ? places[0] : undefined;
}

export default async function HomePage({ searchParams }: Props) {
  const [{ identity, siteUrl, offered, site, autoReply }, params] = await Promise.all([loadSiteContext(), searchParams]);
  const form = await prepareDemandeForm("site-accueil");
  const service = preselectedService(params.service);
  const theme = siteTheme(offered);
  const copy = THEME_COPY[theme];
  // Formules d'abonnement : seulement pour une société de vitres (remises de la grille des vitres).
  const offers = theme === "vitres" ? await loadSiteOffers() : NO_SITE_OFFERS;
  const prices = await loadSitePrices();
  const groups = visibleGroups(offered);
  const groupPhotos = photosForCards(groups.map((g) => g.services[0].key));
  const sectors = sectorsWithPages(site);
  const jsonLd = localBusinessJsonLd(
    identity,
    siteUrl,
    groups.flatMap((g) =>
      g.services.map((s) => {
        const page = servicePageFor(s.key);
        return { name: s.name, ...(page ? { url: `${siteUrl}/prestations/${page.slug}` } : {}) };
      }),
    ),
    sectors.flatMap((sector) => sector.communes.map((c) => ({ name: c.name, url: `${siteUrl}${communePath(c)}` }))),
  );

  const heroPhoto = theme === "vitres" ? HOME_PHOTOS.hero : null;
  const zoneLabel = identity.zoneName ?? (identity.city && identity.department ? `${identity.city} · ${identity.department}` : null);
  const eyebrow = copy.heroEyebrow ? (
    <>
      {copy.heroEyebrow}
      {zoneLabel ? (
        <>
          {" · "}
          <span className="whitespace-nowrap">{zoneLabel}</span>
        </>
      ) : null}
    </>
  ) : (
    (zoneLabel ?? "Propreté & remise en état")
  );
  const windowFromCents = theme === "vitres" ? (prices?.windowFromCents ?? null) : null;
  // Minimum par passage (grille des particuliers) : dit à côté du prix d'appel, pour ne tromper personne.
  const minimumCents = theme === "vitres" ? (prices?.particuliers?.minimumCents ?? null) : null;
  // Délai d'envoi du devis promis (Réglages > Site) : « sous 24 h », sinon rien.
  const quoteDelay = offers.quoteWithinHours ? ` sous ${offers.quoteWithinHours}\u00a0h` : "";
  // Crédit d'impôt activé (Réglages > Devis) et prix publiés : un cas chiffré par le moteur, prix
  // facturé en grand, reste à charge à côté en plus petit (arrêté du 17 mars 2015, art. 5).
  const taxFigures = offers.taxCredit ? (prices?.taxCredit ?? null) : null;
  const underline = "font-semibold whitespace-nowrap text-[#1C2B3A] underline decoration-[#C9A46B] decoration-2 underline-offset-4";
  // Prix d'appel (grille) sous le titre du haut de page ; avec le crédit d'impôt, le cas chiffré passe devant.
  const priceRow =
    taxFigures && offers.taxCredit ? (
      <div className="space-y-3">
        <TaxCreditTicket example={taxFigures.featured} />
        <p className="max-w-xl leading-relaxed text-[#3C4956]">
          {offers.taxCredit.advance
            ? "Avec l'avance immédiate de l'Urssaf, vous ne réglez que cette part."
            : "Vous réglez la facture, puis les impôts vous rendent la moitié."}{" "}
          <Link href={TAX_CREDIT_PATH} className={underline}>
            Comment ça marche
          </Link>
        </p>
        {windowFromCents !== null ? (
          <p className="text-[0.95rem] text-[#5B6670]">
            Dès <span className="whitespace-nowrap">{euros(windowFromCents)}</span> la fenêtre
            {minimumCents !== null ? (
              <>
                , minimum <span className="whitespace-nowrap">{euros(minimumCents)}</span> par passage
              </>
            ) : null}
            . Prix TTC. Devis gratuit{quoteDelay}.
          </p>
        ) : null}
      </div>
    ) : windowFromCents !== null ? (
      <p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[#3C4956]">
        <span className="site-price-tag">
          Dès <strong className="font-display text-[1.2rem] font-semibold whitespace-nowrap">{euros(windowFromCents)}</strong> la fenêtre
        </span>
        {minimumCents !== null ? (
          <span>
            Minimum <span className="whitespace-nowrap">{euros(minimumCents)}</span> par passage · devis gratuit{quoteDelay}
          </span>
        ) : (
          <span>{quoteDelay ? `Devis gratuit${quoteDelay}` : "Devis gratuit, réponse rapide"}</span>
        )}
      </p>
    ) : null;
  // Offre de bienvenue en cours (réglage) : la promesse des publicités se retrouve sur le site.
  const welcomeNote = offers.welcome ? (
    <p className="site-offer">
      <span className="site-offer-rate">{offers.welcome.discountLabel}</span>
      <span className="site-offer-body">
        <strong className="site-offer-title">{offers.welcome.title}</strong>
        <span className="site-offer-detail">
          {offers.welcome.detail ? `${offers.welcome.detail} · ` : ""}nouveaux clients ({offers.welcome.places.join(", ")})
        </span>
      </span>
    </p>
  ) : null;
  // Crédit d'impôt activé mais prix non publiés : une phrase, sans chiffre.
  const taxNote =
    offers.taxCredit && !taxFigures ? (
      <p className="text-[0.95rem] text-[#5B6670]">
        {FORMULAS_COPY.taxCredit}{" "}
        <Link href={TAX_CREDIT_PATH} className={underline}>
          Comment ça marche
        </Link>
      </p>
    ) : null;
  // Date des premières interventions, tant qu'elle est à venir (Réglages > Site) : dite au-dessus du formulaire.
  const startNote = offers.start ? (
    <p className="leading-relaxed text-[#3C4956]">
      <strong className="font-semibold text-[#1C2B3A]">Premières interventions à partir du {offers.start.label}.</strong> Demandez votre devis dès maintenant pour réserver
      votre créneau.
    </p>
  ) : null;
  const quoteCard = (
    <QuoteCard form={form} identity={identity} offered={offered} defaultPlace={preselectedPlace(params)} defaultFrequency={preselectedFrequency(params.frequence)} defaultService={service} />
  );
  const commitments = heroCommitments(theme, { formulas: offers.formulas.length > 0, guarantee: offers.guarantee, discountScope: formulaDiscountScope(offers.formulas), quoteWithinHours: offers.quoteWithinHours }).map((c) => (
    <li key={c.title} className="flex gap-3">
      <Check />
      <span>
        <strong className="font-semibold">{c.title}.</strong> <span className="text-[#3C4956]">{c.text}</span>
      </span>
    </li>
  ));
  const phoneLine =
    identity.phoneHref || identity.whatsappHref ? (
      <div className="space-y-3 text-[#3C4956]">
        {identity.phoneHref ? (
          <p>
            Vous préférez en parler ? Appelez le{" "}
            <a href={identity.phoneHref} className="font-semibold whitespace-nowrap text-[#1C2B3A] underline underline-offset-4">
              {identity.phone}
            </a>
          </p>
        ) : null}
        {identity.whatsappHref ? (
          <a href={identity.whatsappHref} target="_blank" rel="noopener noreferrer" className="site-btn site-btn-outline site-btn-whatsapp">
            <WhatsAppIcon />
            Envoyer mes photos sur WhatsApp
          </a>
        ) : null}
      </div>
    ) : null;
  const faq = faqFor(theme, { guarantee: offers.guarantee, weekend: offers.weekend, taxCredit: offers.taxCredit !== null });
  // Sous les engagements : ce qui n'est annoncé que si c'est réglé (assurance, week-end).
  const trustLine = [
    offers.insured ? "Entreprise assurée en responsabilité civile professionnelle." : null,
    offers.weekend ? "Interventions possibles le week-end, sur demande." : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd([jsonLd, faqJsonLd(faq)].filter(Boolean)) }}
      />

      {/*
        Accueil : promesse à gauche, formulaire à droite (au-dessus de la ligne de flottaison).
        Société de vitres : la photo de l'équipe sous le titre, les engagements en bandeau dessous.
      */}
      <section className="site-hero">
        {heroPhoto ? (
          <div className="site-container grid items-start gap-8 py-8 sm:py-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-x-14 lg:gap-y-12 lg:py-14">
            <div className="space-y-6">
              <p className="site-eyebrow">{eyebrow}</p>
              <h1 className="site-h1">{homeTitle(identity, theme, "heroHeadline")}</h1>
              {priceRow}
              {welcomeNote}
              <PhotoFrame photo={heroPhoto} sizes={HERO_SIZES} eager className="site-photo-feature aspect-[4/3] sm:aspect-[16/10]" />
              <p className="max-w-xl text-lg leading-relaxed text-[#3C4956]">{copy.lead}</p>
              {taxNote}
            </div>
            <div className="space-y-5">
              {startNote}
              {quoteCard}
              {phoneLine}
            </div>
            <div className="border-t border-[#E4DDD0] pt-8 lg:col-span-2">
              <ul className="grid gap-4 text-[1.02rem] md:grid-cols-3 md:gap-8">{commitments}</ul>
              {trustLine ? <p className="mt-5 text-[0.95rem] text-[#5B6670]">{trustLine}</p> : null}
            </div>
          </div>
        ) : (
          <div className="site-container grid items-start gap-10 py-12 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14 lg:py-20">
            <div className="space-y-7 lg:pt-6">
              <p className="site-eyebrow">{eyebrow}</p>
              <h1 className="site-h1">{homeTitle(identity, theme, "heroHeadline")}</h1>
              <span className="site-vein" aria-hidden="true" />
              <p className="max-w-xl text-lg leading-relaxed text-[#3C4956]">{copy.lead}</p>
              <ul className="space-y-3 text-[1.02rem]">{commitments}</ul>
              {phoneLine}
            </div>
            {quoteCard}
          </div>
        )}
      </section>

      {/* Vidéos de lavage de vitres : seulement pour une société de vitres. */}
      {theme === "vitres" ? <VideoShowcase videos={SITE_VIDEOS} /> : null}

      <section id="prestations" className="site-section scroll-mt-20" aria-labelledby="titre-prestations">
        <div className="site-container">
          <div className="max-w-2xl space-y-4">
            <p className="site-eyebrow">Prestations</p>
            <h2 id="titre-prestations" className="site-h2">
              {copy.servicesTitle}
            </h2>
            <p className="text-lg text-[#3C4956]">{copy.servicesIntro}</p>
          </div>
          <div className={`mt-12 grid gap-5 ${groups.length === 3 ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
            {groups.map((group, i) => (
              <article key={group.id} className="site-card flex flex-col overflow-hidden">
                {groupPhotos ? (
                  <PhotoFrame
                    photo={groupPhotos[i]}
                    className="aspect-[3/2]"
                    sizes={groups.length === 3 ? CARD_SIZES_THIRD : CARD_SIZES_HALF}
                  />
                ) : null}
                <div className="flex flex-1 flex-col p-6 sm:p-8">
                  <h3 className="font-display text-xl font-semibold">{group.title}</h3>
                  <p className="mt-2 text-[#3C4956]">{group.pitch}</p>
                  <ul className="mt-6 flex-1 divide-y divide-[#E4DDD0] border-t border-[#E4DDD0]">
                    {group.services.map((s) => (
                      <li key={s.key} className="flex items-start justify-between gap-4 py-3.5">
                        <div>
                          <p className="font-semibold">{s.name}</p>
                          <p className="text-sm text-[#5B6670]">{s.detail}</p>
                        </div>
                        <Link href={`/?service=${s.key}#devis`} className="site-link-arrow" aria-label={`Devis pour : ${s.name}`}>
                          Devis
                        </Link>
                      </li>
                    ))}
                  </ul>
                  {group.services.map((s) => servicePageFor(s.key)).filter((p) => p !== null).map((p) => (
                    <Link key={p.slug} href={`/prestations/${p.slug}`} className="mt-5 text-sm font-semibold text-[#1C2B3A] underline decoration-[#C9A46B] decoration-2 underline-offset-4">
                      Tout savoir : {p.shortName.toLowerCase()}
                    </Link>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <FormulasSection formulas={offers.formulas} taxCredit={offers.taxCredit !== null} pricesLink={prices !== null} />

      <TaxCreditSection taxCredit={offers.taxCredit} company={identity.name} />

      <section id="fonctionnement" className="site-section site-band scroll-mt-20" aria-labelledby="titre-fonctionnement">
        <div className="site-container">
          <div className="max-w-2xl space-y-4">
            <p className="site-eyebrow">Comment ça marche</p>
            <h2 id="titre-fonctionnement" className="site-h2">
              Simple, du premier message à l&apos;intervention
            </h2>
          </div>
          <ol className="mt-12 grid gap-8 md:grid-cols-3">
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
      </section>

      <section id="zone" className="site-section scroll-mt-20" aria-labelledby="titre-zone">
        <div className="site-container grid items-start gap-10 md:grid-cols-[1fr_auto]">
          <div className="max-w-3xl space-y-4">
            <p className="site-eyebrow">Zone d&apos;intervention</p>
            <h2 id="titre-zone" className="site-h2">
              {identity.zoneName ?? (identity.city ? `${identity.city} et alentours` : "Près de chez vous")}
            </h2>
            <p className="text-lg leading-relaxed text-[#3C4956]">
              {mainCitiesLabel(identity) && identity.radiusKm
                ? `Nous intervenons autour de ${mainCitiesLabel(identity)}, dans un rayon d'environ ${identity.radiusKm} km${identity.department ? `, en ${identity.department}` : ""}.`
                : "Indiquez votre code postal dans le formulaire : nous vous disons rapidement si nous intervenons chez vous."}{" "}
              Votre commune n&apos;est pas citée ? Faites quand même votre demande : nous vous répondons dans tous les cas.
            </p>
            {sectors.length > 0 ? (
              <div className="grid gap-6 pt-4 sm:grid-cols-2">
                {sectors.map((sector) => (
                  <div key={sector.name}>
                    <h3 className="font-display text-lg font-semibold">{sector.name}</h3>
                    <ul className="mt-3 flex flex-wrap gap-2">
                      {sector.communes.map((c) => (
                        <li key={c.citycode}>
                          <Link href={communePath(c)} className="site-choice no-underline hover:border-[#1C2B3A]">
                            {c.name}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : null}
            {sectors.length > 0 ? (
              <p className="pt-2">
                <Link href={ZONE_PATH} className="site-link-arrow">
                  Toute notre zone d&apos;intervention
                </Link>
              </p>
            ) : null}
          </div>
          {theme === "vitres" ? (
            <PhotoFrame photo={HOME_PHOTOS.zone} sizes={ZONE_SIZES} className="site-photo-feature aspect-[4/3] w-full md:aspect-[4/5] md:w-[18rem] lg:w-[22rem]" />
          ) : (
            <LogoMark className="hidden h-40 w-auto opacity-90 md:block" />
          )}
        </div>
      </section>

      <FaqSection title="Ce qu'on nous demande souvent" items={faq} />

      <CallToAction identity={identity} />
    </>
  );
}
