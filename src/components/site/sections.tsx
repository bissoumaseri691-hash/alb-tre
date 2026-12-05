/**
 * Blocs partagés des pages du site (composants serveur) : fil d'Ariane, liste à puces cochées,
 * questions fréquentes, bandeau d'appel final.
 */
import Link from "next/link";
import type { SiteIdentity } from "@/lib/site/identity";

export function Check() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="mt-0.5 size-5 shrink-0">
      <circle cx="10" cy="10" r="10" fill="#1C2B3A" />
      <path d="M6 10.4l2.6 2.6L14 7.6" fill="none" stroke="#C9A46B" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export type Crumb = { name: string; path: string };

/** Fil d'Ariane visible (le dernier élément est la page courante). */
export function Breadcrumbs({ items }: { items: readonly Crumb[] }) {
  return (
    <nav aria-label="Fil d'Ariane" className="text-sm text-[#5B6670]">
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {items.map((item, i) => (
          <li key={item.path} className="flex items-center gap-2">
            {i > 0 ? <span aria-hidden="true">/</span> : null}
            {i === items.length - 1 ? (
              <span aria-current="page" className="text-[#1C2B3A]">
                {item.name}
              </span>
            ) : (
              <Link href={item.path} className="underline-offset-4 hover:underline">
                {item.name}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Données structurées du fil d'Ariane. */
export function breadcrumbJsonLd(items: readonly Crumb[], siteUrl: string) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: `${siteUrl}${item.path === "/" ? "/" : item.path}`,
    })),
  };
}

export function CheckList({ items }: { items: readonly string[] }) {
  return (
    <ul className="space-y-3 text-[1.02rem]">
      {items.map((text) => (
        <li key={text} className="flex gap-3">
          <Check />
          <span className="text-[#3C4956]">{text}</span>
        </li>
      ))}
    </ul>
  );
}

export function FaqSection({ id = "faq", title, items }: { id?: string; title: string; items: ReadonlyArray<{ question: string; answer: string }> }) {
  return (
    <section id={id} className="site-section site-band scroll-mt-20" aria-labelledby={`titre-${id}`}>
      <div className="site-container grid gap-10 lg:grid-cols-[0.8fr_1.2fr]">
        <div className="space-y-4">
          <p className="site-eyebrow">Questions fréquentes</p>
          <h2 id={`titre-${id}`} className="site-h2">
            {title}
          </h2>
        </div>
        <div className="site-faq">
          {items.map((item) => (
            <details key={item.question}>
              <summary>{item.question}</summary>
              <p>{item.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export function CallToAction({ identity, title = "Un devis gratuit, sans engagement" }: { identity: SiteIdentity; title?: string }) {
  return (
    <section className="site-dark" aria-labelledby="titre-appel">
      <div className="site-container flex flex-col items-start justify-between gap-8 py-16 md:flex-row md:items-center">
        <div className="space-y-3">
          <h2 id="titre-appel" className="font-display text-3xl font-semibold text-[#F3EFE7]">
            {title}
          </h2>
          <p className="text-[#C9A46B]">Décrivez vos vitres en deux minutes, photos comprises.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <a href="#devis" className="site-btn site-btn-light">
            Demander mon devis
          </a>
          {identity.phoneHref ? (
            <a href={identity.phoneHref} className="site-btn site-btn-outline-light">
              Appeler le {identity.phone}
            </a>
          ) : null}
        </div>
      </div>
    </section>
  );
}
