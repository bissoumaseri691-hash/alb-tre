"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  CONSENT_OPEN_EVENT,
  CONSENT_SHOW_DELAY_MS,
  LEAD_PATHS,
  META_COOKIES,
  consentCookie,
  consentCopy,
  expireCookieLines,
  readConsent,
  type ConsentChoice,
} from "@/lib/site/consent";
import type { ConsentPhoto } from "@/content/photos";
import { LogoMark } from "./logo";

type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...args: unknown[]) => void; queue?: unknown[]; loaded?: boolean; version?: string; push?: unknown };

declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
  }
}

/**
 * Code de base du pixel Meta (documentation « Meta Pixel — Get started », vérifiée le 5 décembre
 * 2026) : file d'attente `fbq`, script `https://connect.facebook.net/en_US/fbevents.js`,
 * `fbq('init', id)`, `fbq('track', 'PageView')`. Exécuté SEULEMENT après l'accord.
 */
function loadPixel(pixelId: string): void {
  if (window.fbq) return;
  const n = function (...args: unknown[]) {
    if (n.callMethod) n.callMethod(...args);
    else n.queue!.push(args);
  } as Fbq;
  window.fbq = n;
  if (!window._fbq) window._fbq = n;
  n.push = n;
  n.loaded = true;
  n.version = "2.0";
  n.queue = [];
  const script = document.createElement("script");
  script.async = true;
  script.src = "https://connect.facebook.net/en_US/fbevents.js";
  document.head.appendChild(script);
  n("init", pixelId);
}

/**
 * Bandeau de consentement du site public (SPEC « Conformité » : pixel chargé seulement après
 * accord). « Refuser » est aussi visible et aussi simple qu'« Accepter » ; le choix est gardé
 * 6 mois ; le lien « Cookies » du pied de page rouvre le bandeau. Retirer son accord efface les
 * cookies de Meta et recharge la page (le script n'est alors plus chargé).
 *
 * Inciter sans forcer (7 décembre 2026) : carte flottante discrète plutôt qu'une barre, logo de
 * la société, texte honnête sur l'utilité de l'accord (`consentCopy`), apparition douce après
 * un court délai (la page s'affiche d'abord), texte adapté sur la page « merci ».
 */
/** Le choix vit dans un cookie : lu comme une source externe (rien côté serveur). */
const CHANGE_EVENT = "albatre:consentement-change";
function subscribe(callback: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, callback);
  return () => window.removeEventListener(CHANGE_EVENT, callback);
}
const readChoice = (): ConsentChoice | null => readConsent(document.cookie);
const serverChoice = (): "inconnu" => "inconnu";

export function AdConsent({ pixelId, companyName, city, photo = null }: { pixelId: string; companyName: string; city: string | null; photo?: ConsentPhoto | null }) {
  const pathname = usePathname();
  const choice = useSyncExternalStore(subscribe, readChoice, serverChoice);
  const [reopened, setReopened] = useState(false);
  // Première apparition après un court délai ; rouvert depuis le pied de page : tout de suite.
  const [ready, setReady] = useState(false);
  const tracked = useRef<string | null>(null);
  const open = (choice === null && ready) || reopened;

  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), CONSENT_SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const reopen = () => setReopened(true);
    window.addEventListener(CONSENT_OPEN_EVENT, reopen);
    return () => window.removeEventListener(CONSENT_OPEN_EVENT, reopen);
  }, []);

  useEffect(() => {
    if (choice !== "oui") return;
    loadPixel(pixelId);
    if (tracked.current === pathname) return;
    tracked.current = pathname;
    window.fbq?.("track", "PageView");
    if (LEAD_PATHS.includes(pathname)) window.fbq?.("track", "Lead");
  }, [choice, pathname, pixelId]);

  const decide = useCallback(
    (next: ConsentChoice) => {
      const previous = choice;
      document.cookie = consentCookie(next, window.location.protocol === "https:");
      setReopened(false);
      if (next === "non" && previous === "oui") {
        for (const name of META_COOKIES) for (const line of expireCookieLines(name, window.location.hostname)) document.cookie = line;
        window.location.reload();
        return;
      }
      window.dispatchEvent(new Event(CHANGE_EVENT));
    },
    [choice],
  );

  if (!open) return null;
  const copy = consentCopy({ companyName, city, afterLead: LEAD_PATHS.includes(pathname) });
  return (
    <div role="dialog" aria-modal="false" aria-labelledby="cookies-titre" aria-describedby="cookies-texte" className="site-consent">
      {/* Visuel : l'équipe au travail. Bandeau en haut de la carte dès 640 px, vignette à côté du titre sur téléphone. */}
      {photo ? (
        <div className="site-consent-band" aria-hidden="true">
          <Image src={photo.src} alt="" fill sizes="432px" placeholder="blur" className="object-cover" style={{ objectPosition: photo.band }} />
        </div>
      ) : null}
      <div className="flex items-center gap-3">
        {photo ? (
          <span className="site-consent-thumb" aria-hidden="true">
            <Image
              src={photo.src}
              alt=""
              fill
              sizes="160px"
              className="object-cover"
              style={{ objectPosition: photo.thumb.position, transformOrigin: photo.thumb.origin, transform: `scale(${photo.thumb.scale})` }}
            />
          </span>
        ) : null}
        <LogoMark className={photo ? "hidden h-7 w-auto sm:block" : "h-7 w-auto"} />
        <p id="cookies-titre" className="font-display text-[1.02rem] font-semibold leading-snug text-[#1C2B3A]">
          {copy.title}
        </p>
      </div>
      <p id="cookies-texte" className="mt-2.5 text-[0.84rem] leading-[1.45] text-[#3C4956] sm:text-[0.875rem]">
        {copy.intro ? <span className="max-sm:hidden">{copy.intro} </span> : null}
        {copy.text}
      </p>
      <p className="mt-2 text-[0.76rem] leading-snug text-[#5B6670]">
        {copy.note}{" "}
        <Link href="/confidentialite#cookies" className="underline underline-offset-2">
          En savoir plus
        </Link>
      </p>
      {/* Deux boutons identiques, de même largeur : refuser est aussi simple qu'accepter. */}
      <div className="mt-3.5 grid grid-cols-2 gap-2">
        <button type="button" className="site-btn site-btn-primary" onClick={() => decide("non")}>
          Refuser
        </button>
        <button type="button" className="site-btn site-btn-primary" onClick={() => decide("oui")}>
          Accepter
        </button>
      </div>
    </div>
  );
}

/** Lien du pied de page : rouvre le bandeau pour changer d'avis. */
export function CookieSettingsLink() {
  return (
    <button type="button" className="site-footer-link" onClick={() => window.dispatchEvent(new Event(CONSENT_OPEN_EVENT))}>
      Cookies
    </button>
  );
}
