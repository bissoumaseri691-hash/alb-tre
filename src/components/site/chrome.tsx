/**
 * En-tête et pied de page du site vitrine et des pages publiques (formulaires, confidentialité).
 * Composants serveur ; seul le menu du téléphone (`MobileNav`) s'exécute dans le navigateur.
 * Identité lue dans les réglages (props).
 */
import Link from "next/link";
import type { CommuneContent } from "@/content/communes";
import type { ServicePage } from "@/content/services";
import { TAX_CREDIT_PATH, THEME_COPY, siteTheme, visibleGroups } from "@/content/site";
import { VERANDA_PAGE, VERANDA_PATH, verandaPagePublished } from "@/content/veranda";
import type { SiteTaxCredit } from "@/lib/site/offers";
import { ZONE_PATH, communePath } from "@/lib/site/communes";
import type { SiteIdentity } from "@/lib/site/identity";
import { CookieSettingsLink } from "./ad-consent";
import { Logo } from "./logo";
import { MobileNav } from "./mobile-nav";

function PhoneIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />
    </svg>
  );
}

export function SiteHeader({
  identity,
  hasZonePage,
  hasPricesPage = false,
  hasTaxCreditPage = false,
}: {
  identity: SiteIdentity;
  hasZonePage: boolean;
  hasPricesPage?: boolean;
  /** Page « Crédit d'impôt » publiée (crédit d'impôt activé avec son numéro). */
  hasTaxCreditPage?: boolean;
}) {
  // Quatre liens au plus (l'en-tête déborde au-delà) : « Tarifs » remplace « Questions » quand la
  // page existe, « Crédit d'impôt » remplace « Comment ça marche ».
  const nav = [
    { href: "/#prestations", label: "Prestations" },
    ...(hasPricesPage ? [{ href: "/tarifs", label: "Tarifs" }] : []),
    hasTaxCreditPage ? { href: TAX_CREDIT_PATH, label: "Crédit d'impôt" } : { href: "/#fonctionnement", label: "Comment ça marche" },
    { href: hasZonePage ? ZONE_PATH : "/#zone", label: "Zone d'intervention" },
    ...(hasPricesPage ? [] : [{ href: "/#faq", label: "Questions" }]),
  ];
  return (
    <header className="site-header">
      {/* Téléphone : logo réduit, « Devis gratuit » resserré, menu hamburger (l'appel est dans le menu) : aucun débordement dès 320 px. */}
      <div className="site-container flex h-16 items-center justify-between gap-2 sm:h-[4.5rem] sm:gap-4">
        <Link href="/" className="min-w-0 no-underline" aria-label={`${identity.name}, accueil`}>
          <Logo name={identity.name} size="header" />
        </Link>
        <nav aria-label="Navigation principale" className="hidden lg:block">
          <ul className="flex items-center gap-7 text-[0.95rem] font-medium">
            {nav.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className="site-nav-link">
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {identity.phoneHref ? (
            <a href={identity.phoneHref} className="site-btn site-btn-ghost max-sm:hidden" aria-label={`Appeler le ${identity.phone}`}>
              <PhoneIcon className="size-5" />
              <span>{identity.phone}</span>
            </a>
          ) : null}
          <Link href="/#devis" className="site-btn site-btn-primary site-btn-header">
            <span>
              Devis<span className="max-[359px]:sr-only"> gratuit</span>
            </span>
          </Link>
          <MobileNav items={nav} phone={identity.phone} phoneHref={identity.phoneHref} />
        </div>
      </div>
    </header>
  );
}

export function SiteFooter({
  identity,
  offered,
  servicePages,
  communes,
  cookieSettings = false,
  hasPricesPage = false,
  taxCredit = null,
}: {
  /** Lien « Tarifs » : seulement quand la page est publiée. */
  hasPricesPage?: boolean;
  /** Crédit d'impôt activé : lien vers sa page et mention de l'organisme déclaré « services à la personne ». */
  taxCredit?: SiteTaxCredit | null;
  /** Lien « Cookies » (rouvre le bandeau) : seulement quand un pixel est réglé. */
  cookieSettings?: boolean;
  identity: SiteIdentity;
  offered: readonly string[];
  /** Pages de prestations publiées (liens directs), sinon les groupes de l'accueil. */
  servicePages: readonly ServicePage[];
  /** Communes qui ont une page. */
  communes: readonly CommuneContent[];
}) {
  const year = new Date().getFullYear();
  const groups = visibleGroups(offered);
  return (
    <footer className="site-dark">
      <div
        className={`site-container grid gap-10 py-14 sm:grid-cols-2 ${communes.length > 0 ? "lg:grid-cols-[1.3fr_1fr_1fr_1fr]" : "md:grid-cols-[1.4fr_1fr_1fr]"}`}
      >
        <div className="space-y-4">
          <Logo name={identity.name} tagline={THEME_COPY[siteTheme(offered)].tagline} tone="paper" />
          <p className="max-w-sm text-sm leading-relaxed text-[#D9D3C7]">
            {THEME_COPY[siteTheme(offered)].footerIntro}
            {identity.mainCities.length > 0 ? ` autour de ${identity.mainCities.join(" et ")}` : identity.city ? ` à ${identity.city} et alentours` : ""}.
          </p>
        </div>
        <div>
          <h2 className="site-footer-title">Prestations</h2>
          <ul className="space-y-1 text-sm">
            {servicePages.length > 0
              ? servicePages.map((page) => (
                  <li key={page.slug}>
                    <Link href={`/prestations/${page.slug}`} className="site-footer-link">
                      {page.shortName}
                    </Link>
                  </li>
                ))
              : groups.map((group) => (
                  <li key={group.id}>
                    <Link href="/#prestations" className="site-footer-link">
                      {group.title}
                    </Link>
                  </li>
                ))}
            {verandaPagePublished(offered) ? (
              <li>
                <Link href={VERANDA_PATH} className="site-footer-link">
                  {VERANDA_PAGE.shortName}
                </Link>
              </li>
            ) : null}
            {hasPricesPage ? (
              <li>
                <Link href="/tarifs" className="site-footer-link">
                  Tarifs
                </Link>
              </li>
            ) : null}
            {taxCredit ? (
              <li>
                <Link href={TAX_CREDIT_PATH} className="site-footer-link">
                  Crédit d&apos;impôt
                </Link>
              </li>
            ) : null}
          </ul>
        </div>
        {communes.length > 0 ? (
          <div>
            <h2 className="site-footer-title">Zone d&apos;intervention</h2>
            {/* Téléphone : deux colonnes (dix communes), une seule à partir de 640 px. */}
            <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:block sm:space-y-1">
              {communes.map((c) => (
                <li key={c.citycode}>
                  <Link href={communePath(c)} className="site-footer-link">
                    {c.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div>
          <h2 className="site-footer-title">Contact</h2>
          <ul className="space-y-1 text-sm text-[#D9D3C7]">
            {identity.phoneHref ? (
              <li>
                <a href={identity.phoneHref} className="site-footer-link">
                  {identity.phone}
                </a>
              </li>
            ) : null}
            {identity.email ? (
              <li>
                <a href={`mailto:${identity.email}`} className="site-footer-link">
                  {identity.email}
                </a>
              </li>
            ) : null}
            <li>
              <Link href="/demande" className="site-footer-link">
                Demander un devis gratuit
              </Link>
            </li>
            {identity.profiles.map((p) => (
              <li key={p.kind}>
                <a href={p.url} className="site-footer-link" rel="noopener noreferrer me">
                  {p.kind === "google" ? "Notre fiche Google" : p.kind === "pagesjaunes" ? "Notre fiche PagesJaunes" : p.label}
                </a>
              </li>
            ))}
            {identity.reviewUrl ? (
              <li>
                <a href={identity.reviewUrl} className="site-footer-link" rel="noopener noreferrer">
                  Laisser un avis Google
                </a>
              </li>
            ) : null}
          </ul>
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="site-container flex flex-col gap-3 py-5 text-xs text-[#AFA89B] sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {year} {identity.legalName ?? identity.name}
            {identity.siret ? ` · SIRET ${identity.siret}` : ""}
            {taxCredit
              ? taxCredit.cooperative
                ? ` · Membre de la coopérative ${taxCredit.cooperative}, déclarée services à la personne n° ${taxCredit.declaration}`
                : ` · Services à la personne, déclaration n° ${taxCredit.declaration}`
              : ""}
          </p>
          <nav aria-label="Informations légales">
            <ul className="flex flex-wrap gap-x-5 gap-y-2">
              <li>
                <Link href="/mentions-legales" className="site-footer-link">
                  Mentions légales
                </Link>
              </li>
              <li>
                <Link href="/confidentialite" className="site-footer-link">
                  Confidentialité
                </Link>
              </li>
              {cookieSettings ? (
                <li>
                  <CookieSettingsLink />
                </li>
              ) : null}
            </ul>
          </nav>
        </div>
      </div>
    </footer>
  );
}
