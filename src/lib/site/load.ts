import "server-only";
import { cache } from "react";
import { connection } from "next/server";
import { getDb } from "@/db";
import { env } from "@/lib/env";
import { getActiveServiceArea } from "@/lib/geo";
import { captureError } from "@/lib/observability";
import { loadPricingConfig, loadWindowGrid } from "@/lib/pricing/store";
import { civilDateIn } from "@/lib/pricing/welcome";
import { getSetting, SETTINGS_DEFAULTS, type SettingValue } from "@/lib/settings";
import type { ServiceKey } from "@/lib/domain";
import { clientAutoReplyActive } from "./auto-reply";
import { validPixelId } from "./consent";
import { siteFormulas, type SiteFormula } from "./formulas";
import { siteTaxCredit, siteWelcomeOffer, upcomingStart, type SiteTaxCredit, type SiteWelcomeOffer } from "./offers";
import { publicPrices, type PublicPrices } from "./prices";
import { buildSiteIdentity, type SiteIdentity, type SiteZone } from "./identity";

export type SiteContext = {
  identity: SiteIdentity;
  /** Prestations proposées (réglage `collecte.prestationsProposees`) : le site n'affiche qu'elles. */
  offered: ServiceKey[];
  /** Adresse publique du site (APP_URL), sans barre finale : URL canoniques, sitemap, données structurées. */
  siteUrl: string;
  /** Vrai seulement en production : ailleurs (staging, local), rien n'est indexé. */
  indexable: boolean;
  /** Présentation de la zone (réglage `site`) : secteurs et communes mises en avant. */
  site: SettingValue<"site">;
  /** Pixel Meta (Réglages > Publicité) ; null : aucun traceur, aucun bandeau. */
  pixelId: string | null;
  /** Un message automatique part-il vraiment après une demande ? Sinon le site annonce un rappel. */
  autoReply: boolean;
};

/** Adresse publique du site, sans barre finale. */
export function siteUrl(): string {
  return env().APP_URL.replace(/\/+$/, "");
}

/** Le site ne demande l'indexation qu'en production, et seulement une fois le nom de la société réglé. */
export function isIndexableEnvironment(): boolean {
  return env().APP_ENV === "production";
}

/**
 * Identité du site pour la requête en cours (réglages `societe` et zone desservie). Une seule
 * lecture par requête (React `cache`) ; base indisponible : valeurs neutres, erreur signalée.
 * `connection()` : rendu à la requête (les réglages peuvent changer à tout moment, et les pages
 * avec formulaire ont besoin d'un jeton frais).
 */
export const loadSiteContext = cache(async (): Promise<SiteContext> => {
  // Hors du try : pendant le prérendu, connection() interrompt volontairement le rendu.
  await connection();
  let db: ReturnType<typeof getDb>;
  try {
    db = getDb();
  } catch (err) {
    // Base non configurée : le site reste en ligne avec des libellés neutres.
    captureError(err, { source: "site", etape: "connexion-base" });
    const site = structuredClone(SETTINGS_DEFAULTS.site);
    const identity = buildSiteIdentity(structuredClone(SETTINGS_DEFAULTS.societe), null, site);
    return { identity, offered: [...SETTINGS_DEFAULTS.collecte.prestationsProposees], siteUrl: siteUrl(), indexable: false, site, pixelId: null, autoReply: false };
  }
  const [societe, zone, offered, site, pixelId, autoReply] = await Promise.all([
    getSetting(db, "societe").catch((err: unknown) => {
      captureError(err, { source: "site", etape: "lecture-societe" });
      return structuredClone(SETTINGS_DEFAULTS.societe);
    }),
    getActiveServiceArea(db)
      .then(
        (area): SiteZone => ({
          depotLabel: area.depotLabel,
          depotLat: area.depotLat,
          depotLng: area.depotLng,
          radiusKm: Number(area.radiusKm),
        }),
      )
      .catch((err: unknown) => {
        captureError(err, { source: "site", etape: "lecture-zone" });
        return null;
      }),
    getSetting(db, "collecte")
      .then((c) => c.prestationsProposees)
      .catch((err: unknown) => {
        captureError(err, { source: "site", etape: "lecture-prestations" });
        return [...SETTINGS_DEFAULTS.collecte.prestationsProposees];
      }),
    getSetting(db, "site").catch((err: unknown) => {
      captureError(err, { source: "site", etape: "lecture-secteurs" });
      return structuredClone(SETTINGS_DEFAULTS.site);
    }),
    getSetting(db, "publicite")
      .then((p) => validPixelId(p.pixelId))
      .catch((err: unknown) => {
        captureError(err, { source: "site", etape: "lecture-pixel" });
        return null;
      }),
    getSetting(db, "agents")
      .then((agents) => {
        const e = env();
        return clientAutoReplyActive(agents, { resendApiKey: e.RESEND_API_KEY, emailFrom: e.EMAIL_FROM, brevoApiKey: e.BREVO_API_KEY, smsSender: e.SMS_SENDER });
      })
      .catch((err: unknown) => {
        // Dans le doute, ne rien promettre : le site annonce un rappel.
        captureError(err, { source: "site", etape: "lecture-envois" });
        return false;
      }),
  ]);
  const identity = buildSiteIdentity(societe, zone, site);
  return { identity, offered, siteUrl: siteUrl(), indexable: isIndexableEnvironment() && !identity.placeholderName, site, pixelId, autoReply };
});

export type SiteOffers = {
  /** Formules d'abonnement, d'après les remises de la grille des vitres (particuliers). */
  formulas: SiteFormula[];
  /**
   * Crédit d'impôt « services à la personne » activé avec son numéro (Réglages > Devis) : numéro de
   * déclaration, coopérative éventuelle, avance immédiate ; null : rien n'est annoncé.
   */
  taxCredit: SiteTaxCredit | null;
  /** Garantie « zéro trace » : annoncée tant que le texte de garantie est réglé (Réglages > Grille > Contrat d'entretien). */
  guarantee: boolean;
  /** Offre de bienvenue en cours (réglage `offreBienvenue`), celle des publicités. */
  welcome: SiteWelcomeOffer | null;
  /** Assurance RC pro renseignée (Réglages > Société) : mentionnée seulement dans ce cas. */
  insured: boolean;
  /** Délai d'envoi du devis promis, en heures (réglage `site.devisSousHeures`) ; null : aucune promesse. */
  quoteWithinHours: number | null;
  /** Interventions possibles le week-end (réglage `site.interventionWeekend`). */
  weekend: boolean;
  /** Date des premières interventions, tant qu'elle est à venir (réglage `site.debutInterventions`). */
  start: { date: string; label: string } | null;
  /** Bloc « En vidéo » de l'accueil (réglage `site.afficherVideos`). */
  videos: boolean;
};

/** Aucune offre : société sans vitres, grille absente ou base indisponible. */
export const NO_SITE_OFFERS: SiteOffers = { formulas: [], taxCredit: null, guarantee: false, welcome: null, insured: false, quoteWithinHours: null, weekend: false, start: null, videos: false };

/**
 * Offres affichées sur le site : formules (grille tarifaire des vitres) et crédit d'impôt
 * (réglage `devis`). Base indisponible ou grille absente : rien n'est affiché, erreur signalée.
 */
export const loadSiteOffers = cache(async (): Promise<SiteOffers> => {
  await connection();
  try {
    const db = getDb();
    const [grid, devis, contrat, bienvenue, horaires, societe, site] = await Promise.all([
      loadWindowGrid(db, "vitres"),
      getSetting(db, "devis"),
      getSetting(db, "contrat"),
      getSetting(db, "offreBienvenue"),
      getSetting(db, "horaires"),
      getSetting(db, "societe"),
      getSetting(db, "site"),
    ]);
    const today = civilDateIn(new Date(), horaires.fuseau);
    return {
      formulas: siteFormulas(grid?.grid.frequenceRemiseBp, grid?.grid.remiseDesLe2ePassage === true),
      taxCredit: siteTaxCredit(devis),
      guarantee: contrat.garantie.trim() !== "",
      welcome: siteWelcomeOffer(bienvenue, today),
      insured: societe.assuranceRcPro.trim() !== "",
      quoteWithinHours: site.devisSousHeures > 0 ? site.devisSousHeures : null,
      weekend: site.interventionWeekend,
      start: upcomingStart(site.debutInterventions, today),
      videos: site.afficherVideos,
    };
  } catch (err) {
    captureError(err, { source: "site", etape: "lecture-offres" });
    return NO_SITE_OFFERS;
  }
});

/**
 * Prix publics (page « Tarifs ») : seulement si le dirigeant l'a activée (réglage
 * `site.afficherTarifs`) et que la grille des particuliers est réglée ; sinon null. Montants tirés
 * de la grille et du moteur de prix (`publicPrices`). Base indisponible : null, erreur signalée.
 */
export const loadSitePrices = cache(async (): Promise<PublicPrices | null> => {
  const { site, offered } = await loadSiteContext();
  if (!site.afficherTarifs || !offered.includes("vitres")) return null;
  try {
    const db = getDb();
    const [particuliers, pros, config] = await Promise.all([
      loadWindowGrid(db, "vitres"),
      offered.includes("vitres_professionnels") ? loadWindowGrid(db, "vitres_professionnels") : Promise.resolve(null),
      loadPricingConfig(db),
    ]);
    return publicPrices({ particuliers, pros, config });
  } catch (err) {
    captureError(err, { source: "site", etape: "lecture-tarifs" });
    return null;
  }
});
