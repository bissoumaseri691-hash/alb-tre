"use client";

/**
 * Origine de la demande, sans cookie ni stockage sur l'appareil :
 * - `LandingMemo` (dans la mise en page du site, montée une seule fois par visite) garde EN
 *   MÉMOIRE la page d'arrivée et ses seuls paramètres utiles (`utm_*`, présence d'un clic
 *   publicitaire, jamais son identifiant) ;
 * - `OriginFields` (dans chaque formulaire) envoie cette page d'arrivée, la page du formulaire
 *   et le domaine du site d'origine. Le serveur revalide et minimise tout (`parseLeadOrigin`).
 * Recharger la page ou ouvrir un nouvel onglet efface la mémoire : c'est voulu.
 */
import { useEffect, useState } from "react";
import { AD_CLICK_PARAMS, UTM_KEYS } from "@/lib/crm/origin-keys";
import { ORIGIN_FIELDS } from "@/lib/forms/shared";

let landing: string | null = null;

/** Chemin de la page et paramètres utiles seulement (identifiants de clic remplacés par « 1 »). */
function minimalUrl(): string {
  const params = new URLSearchParams();
  const current = new URLSearchParams(window.location.search);
  for (const key of UTM_KEYS) {
    const v = current.get(`utm_${key}`);
    if (v) params.set(`utm_${key}`, v.slice(0, 100));
  }
  for (const key of Object.keys(AD_CLICK_PARAMS)) if (current.has(key)) params.set(key, "1");
  const query = params.toString();
  return `${window.location.pathname}${query ? `?${query}` : ""}`;
}

function rememberLanding() {
  if (landing === null) landing = minimalUrl();
}

/** Mémorise la page d'arrivée de la visite (à placer dans la mise en page du site). */
export function LandingMemo() {
  useEffect(rememberLanding, []);
  return null;
}

/** Domaine du site d'origine, seulement s'il est extérieur au nôtre. */
function externalReferrer(): string {
  try {
    if (!document.referrer) return "";
    const ref = new URL(document.referrer);
    return ref.hostname === window.location.hostname ? "" : ref.hostname;
  } catch {
    return "";
  }
}

/** Champs cachés de l'origine, remplis une fois la page affichée. */
export function OriginFields() {
  const [origin, setOrigin] = useState({ page: "", landing: "", referrer: "" });
  useEffect(() => {
    rememberLanding();
    // Valeurs du navigateur seulement (inconnues au rendu côté serveur).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOrigin({ page: window.location.pathname, landing: landing ?? "", referrer: externalReferrer() });
  }, []);
  return (
    <>
      <input type="hidden" name={ORIGIN_FIELDS.page} value={origin.page} />
      <input type="hidden" name={ORIGIN_FIELDS.landing} value={origin.landing} />
      <input type="hidden" name={ORIGIN_FIELDS.referrer} value={origin.referrer} />
    </>
  );
}
