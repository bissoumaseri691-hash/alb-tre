"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  CONSENT_OPEN_EVENT,
  LEAD_PATHS,
  META_COOKIES,
  consentCookie,
  expireCookieLines,
  readConsent,
  type ConsentChoice,
} from "@/lib/site/consent";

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
 */
/** Le choix vit dans un cookie : lu comme une source externe (rien côté serveur). */
const CHANGE_EVENT = "albatre:consentement-change";
function subscribe(callback: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, callback);
  return () => window.removeEventListener(CHANGE_EVENT, callback);
}
const readChoice = (): ConsentChoice | null => readConsent(document.cookie);
const serverChoice = (): "inconnu" => "inconnu";

export function AdConsent({ pixelId }: { pixelId: string }) {
  const pathname = usePathname();
  const choice = useSyncExternalStore(subscribe, readChoice, serverChoice);
  const [reopened, setReopened] = useState(false);
  const tracked = useRef<string | null>(null);
  const open = choice === null || reopened;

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
  return (
    <div role="dialog" aria-modal="false" aria-labelledby="cookies-titre" className="site-consent">
      <div className="site-container flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="text-sm">
          <p id="cookies-titre" className="font-semibold">
            Mesure de nos publicités
          </p>
          <p>
            Avec votre accord, nous utilisons le pixel de Meta (Facebook, Instagram) pour savoir si nos publicités vous ont
            amené ici. Sans accord, rien n&apos;est chargé. Vous pouvez changer d&apos;avis à tout moment (lien « Cookies » en
            bas de page).{" "}
            <Link href="/confidentialite#cookies" className="underline">
              En savoir plus
            </Link>
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button type="button" className="site-btn site-btn-primary" onClick={() => decide("non")}>
            Refuser
          </button>
          <button type="button" className="site-btn site-btn-primary" onClick={() => decide("oui")}>
            Accepter
          </button>
        </div>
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
