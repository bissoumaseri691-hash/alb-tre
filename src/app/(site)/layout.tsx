import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AdConsent } from "@/components/site/ad-consent";
import { SiteFooter, SiteHeader } from "@/components/site/chrome";
import { LandingMemo } from "@/components/site/origin-fields";
import { CONSENT_PHOTO } from "@/content/photos";
import { offeredServicePages } from "@/content/services";
import { siteTheme } from "@/content/site";
import { offeredWindowPlaces } from "@/lib/domain";
import { publishedCommunes } from "@/lib/site/communes";
import { env } from "@/lib/env";
import { loadSiteContext, loadSiteOffers, loadSitePrices } from "@/lib/site/load";

/**
 * Site vitrine (accueil, puis pages de prestations) : charte Albâtre, en-tête et pied de page
 * publics. Identité lue dans les réglages à chaque requête (voir loadSiteContext).
 */
export async function generateMetadata(): Promise<Metadata> {
  const { siteUrl } = await loadSiteContext();
  const { GOOGLE_SITE_VERIFICATION, BING_SITE_VERIFICATION } = env();
  return {
    metadataBase: new URL(`${siteUrl}/`),
    twitter: { card: "summary_large_image" },
    // Validation Google Search Console et Bing Webmaster Tools par balise (variables d'environnement).
    verification: {
      ...(GOOGLE_SITE_VERIFICATION ? { google: GOOGLE_SITE_VERIFICATION } : {}),
      ...(BING_SITE_VERIFICATION ? { other: { "msvalidate.01": BING_SITE_VERIFICATION } } : {}),
    },
  };
}

export default async function SiteLayout({ children }: { children: ReactNode }) {
  const [{ identity, offered, site, pixelId }, prices] = await Promise.all([loadSiteContext(), loadSitePrices()]);
  // Pages de communes : seulement tant qu'une prestation de vitres est proposée.
  const communes = offeredWindowPlaces(offered).length > 0 ? publishedCommunes(site) : [];
  // Crédit d'impôt (page, lien, mention du pied de page) : seulement pour une société de vitres.
  const taxCredit = siteTheme(offered) === "vitres" ? (await loadSiteOffers()).taxCredit : null;
  return (
    <div className="site flex min-h-full flex-1 flex-col">
      <LandingMemo />
      <a href="#contenu" className="site-skip">
        Aller au contenu
      </a>
      <SiteHeader identity={identity} hasZonePage={communes.length > 0} hasPricesPage={prices !== null} hasTaxCreditPage={taxCredit !== null} />
      <main id="contenu" className="flex-1">
        {children}
      </main>
      <SiteFooter identity={identity} offered={offered} servicePages={offeredServicePages(offered)} communes={communes} cookieSettings={pixelId !== null} hasPricesPage={prices !== null} taxCredit={taxCredit} />
      {pixelId ? (
        <AdConsent
          pixelId={pixelId}
          companyName={identity.name}
          city={identity.mainCities[0] ?? identity.city}
          // Visuel du bandeau : l'équipe au travail, seulement pour une société de vitres.
          photo={siteTheme(offered) === "vitres" ? CONSENT_PHOTO : null}
        />
      ) : null}
    </div>
  );
}
