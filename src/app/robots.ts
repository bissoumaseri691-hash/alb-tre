import type { MetadataRoute } from "next";
import { isIndexableEnvironment, siteUrl } from "@/lib/site/load";

/**
 * robots.txt : en production, le site vitrine est ouvert aux moteurs de recherche, sauf le
 * tableau de bord, les API et les liens personnels (qui portent aussi `noindex`). Hors production
 * (staging, local), tout est fermé : un site de test ne doit jamais être indexé.
 */
export default function robots(): MetadataRoute.Robots {
  const base = siteUrl();
  if (!isIndexableEnvironment()) {
    return { rules: [{ userAgent: "*", disallow: "/" }] };
  }
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/auth/", "/completer/", "/desinscription", "/demande/merci", "/mfa", "/mot-de-passe"],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
