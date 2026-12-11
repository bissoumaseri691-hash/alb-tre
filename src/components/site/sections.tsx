/**
 * Blocs partagés des pages du site (composants serveur) : fil d'Ariane, liste à puces cochées,
 * questions fréquentes, bandeau d'appel final.
 */
import Link from "next/link";
import type { SiteIdentity } from "@/lib/site/identity";

export function Check({ className = "mt-0.5 size-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className={`shrink-0 ${className}`}>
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

/** Pictogramme WhatsApp (bulle et combiné), couleur du texte. */
export function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="size-[1.15rem] shrink-0">
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.87 9.87 0 0 0 4.74 1.21h.01c5.46 0 9.9-4.45 9.9-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Zm0 1.67c2.2 0 4.27.86 5.82 2.42a8.2 8.2 0 0 1 2.41 5.83c0 4.54-3.7 8.23-8.24 8.23-1.48 0-2.93-.39-4.19-1.15l-.3-.17-3.12.82.83-3.04-.2-.31a8.2 8.2 0 0 1-1.26-4.38c0-4.54 3.7-8.25 8.25-8.25Zm-3.52 4.5c-.16 0-.43.06-.66.31-.22.25-.87.85-.87 2.07 0 1.22.89 2.4 1.01 2.56.13.17 1.75 2.67 4.24 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.15-1.18-.06-.1-.23-.16-.48-.29-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.16.25-.64.81-.78.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-2-1.23-.74-.66-1.24-1.47-1.38-1.72-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.13-.15.17-.25.25-.42.08-.16.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.42Z" />
    </svg>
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
          {identity.whatsappHref ? (
            <a href={identity.whatsappHref} target="_blank" rel="noopener noreferrer" className="site-btn site-btn-outline-light">
              <WhatsAppIcon />
              WhatsApp
            </a>
          ) : null}
        </div>
      </div>
    </section>
  );
}
