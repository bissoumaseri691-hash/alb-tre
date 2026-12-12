import type { MetadataRoute } from "next";
import { getDb } from "@/db";
import { captureError } from "@/lib/observability";
import { loadWindowGrid } from "@/lib/pricing/store";
import { SETTINGS_DEFAULTS, getSetting } from "@/lib/settings";
import { siteTheme } from "@/content/site";
import { verandaPagePublished } from "@/content/veranda";
import { siteUrl } from "@/lib/site/load";
import { siteTaxCredit } from "@/lib/site/offers";
import { sitemapEntries } from "@/lib/site/sitemap";

/** Relu à chaque requête : les pages publiées dépendent des réglages (prestations, communes). */
export const dynamic = "force-dynamic";

async function loadSettings() {
  try {
    const db = getDb();
    const [collecte, site, devis] = await Promise.all([getSetting(db, "collecte"), getSetting(db, "site"), getSetting(db, "devis")]);
    const offered = collecte.prestationsProposees;
    // Même règle que la page : réglage activé, vitres proposées et grille des particuliers réglée.
    const pricesPage = site.afficherTarifs && offered.includes("vitres") && (await loadWindowGrid(db, "vitres")) !== null;
    // Même règle que la page : société de vitres, crédit d'impôt activé avec son numéro.
    const taxCreditPage = siteTheme(offered) === "vitres" && siteTaxCredit(devis) !== null;
    const verandaPage = verandaPagePublished(offered);
    return { offered, site, pricesPage, taxCreditPage, verandaPage };
  } catch (err) {
    captureError(err, { source: "site", etape: "plan-du-site" });
    return { offered: [...SETTINGS_DEFAULTS.collecte.prestationsProposees], site: structuredClone(SETTINGS_DEFAULTS.site) };
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteUrl();
  return sitemapEntries(await loadSettings()).map((p) => ({
    url: `${base}${p.path === "/" ? "/" : p.path}`,
    changeFrequency: p.changeFrequency,
    priority: p.priority,
  }));
}
