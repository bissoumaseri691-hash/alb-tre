import type { MetadataRoute } from "next";
import { getDb } from "@/db";
import { captureError } from "@/lib/observability";
import { SETTINGS_DEFAULTS, getSetting } from "@/lib/settings";
import { siteUrl } from "@/lib/site/load";
import { sitemapEntries } from "@/lib/site/sitemap";

/** Relu à chaque requête : les pages publiées dépendent des réglages (prestations, communes). */
export const dynamic = "force-dynamic";

async function loadSettings() {
  try {
    const db = getDb();
    const [collecte, site] = await Promise.all([getSetting(db, "collecte"), getSetting(db, "site")]);
    return { offered: collecte.prestationsProposees, site };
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
