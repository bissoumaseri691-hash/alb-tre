"use client";

/**
 * Menu du site sur téléphone et tablette (sous 1024 px, quand les liens de l'en-tête sont cachés) :
 * bouton hamburger de 44 px, panneau qui s'ouvre sous l'en-tête avec les liens, l'appel et le devis.
 * Se ferme au choix d'un lien, à la touche Échap, au toucher du fond, ou quand l'écran s'élargit.
 * La page ne défile pas derrière le menu ouvert.
 */
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

export type MobileNavItem = { href: string; label: string };

/** Largeur à partir de laquelle l'en-tête affiche ses liens (classe `lg:` de Tailwind). */
const DESKTOP_QUERY = "(min-width: 64rem)";

export function MobileNav({ items, phone, phoneHref }: { items: readonly MobileNavItem[]; phone: string | null; phoneHref: string | null }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    const wide = window.matchMedia(DESKTOP_QUERY);
    const onWide = () => setOpen(false);
    document.addEventListener("keydown", onKey);
    wide.addEventListener("change", onWide);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWide);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  return (
    <div className="lg:hidden">
      <button
        ref={button}
        type="button"
        className="site-menu-btn"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? "Fermer le menu" : "Ouvrir le menu"}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="site-menu-icon" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
      </button>
      <div className="site-menu-backdrop" hidden={!open} onClick={close} aria-hidden="true" />
      <nav id={panelId} aria-label="Menu" className="site-menu-panel" hidden={!open}>
        <div className="site-container">
          <ul>
            {items.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className="site-menu-link" onClick={close}>
                  {item.label}
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-4 text-[#C9A46B]">
                    <path d="m9 6 6 6-6 6" />
                  </svg>
                </Link>
              </li>
            ))}
          </ul>
          <div className="grid gap-2.5 py-5 sm:grid-cols-2">
            {phone && phoneHref ? (
              <a href={phoneHref} className="site-btn site-btn-outline" onClick={close}>
                Appeler le {phone}
              </a>
            ) : null}
            <Link href="/#devis" className="site-btn site-btn-primary" onClick={close}>
              Demander mon devis gratuit
            </Link>
          </div>
        </div>
      </nav>
    </div>
  );
}
