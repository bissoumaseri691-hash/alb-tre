import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AdConsent } from "@/components/site/ad-consent";
import { SiteFooter, SiteHeader } from "@/components/site/chrome";
import { siteFontClasses } from "@/components/site/fonts";
import { LandingMemo } from "@/components/site/origin-fields";
import { offeredServicePages } from "@/content/services";
import { offeredWindowPlaces } from "@/lib/domain";
import { publishedCommunes } from "@/lib/site/communes";
import { loadSiteContext } from "@/lib/site/load";

/**
 * Site vitrine (accueil, puis pages de prestations) : charte Albâtre, en-tête et pied de page
 * publics. Identité lue dans les réglages à chaque requête (voir loadSiteContext).
 */
export async function generateMetadata(): Promise<Metadata> {
  const { siteUrl } = await loadSiteContext();
  return { metadataBase: new URL(`${siteUrl}/`), twitter: { card: "summary_large_image" } };
}

export default async function SiteLayout({ children }: { children: ReactNode }) {
  const { identity, offered, site, pixelId } = await loadSiteContext();
  // Pages de communes : seulement tant qu'une prestation de vitres est proposée.
  const communes = offeredWindowPlaces(offered).length > 0 ? publishedCommunes(site) : [];
  return (
    <div className={`site ${siteFontClasses} flex min-h-full flex-1 flex-col`}>
      <LandingMemo />
      <a href="#contenu" className="site-skip">
        Aller au contenu
      </a>
      <SiteHeader identity={identity} hasZonePage={communes.length > 0} />
      <main id="contenu" className="flex-1">
        {children}
      </main>
      <SiteFooter identity={identity} offered={offered} servicePages={offeredServicePages(offered)} communes={communes} cookieSettings={pixelId !== null} />
      {pixelId ? <AdConsent pixelId={pixelId} /> : null}
    </div>
  );
}
