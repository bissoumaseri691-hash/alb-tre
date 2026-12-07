import { buildLlmsTxt } from "@/lib/site/llms";
import { loadSiteContext, loadSitePrices } from "@/lib/site/load";

/** Résumé du site pour les assistants IA (voir src/lib/site/llms.ts). Relu à chaque requête. */
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const [{ identity, siteUrl, offered, site }, prices] = await Promise.all([loadSiteContext(), loadSitePrices()]);
  return new Response(buildLlmsTxt({ identity, siteUrl, offered, site, prices }), {
    headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
