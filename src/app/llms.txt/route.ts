import { buildLlmsTxt } from "@/lib/site/llms";
import { loadSiteContext } from "@/lib/site/load";

/** Résumé du site pour les assistants IA (voir src/lib/site/llms.ts). Relu à chaque requête. */
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const { identity, siteUrl, offered, site } = await loadSiteContext();
  return new Response(buildLlmsTxt({ identity, siteUrl, offered, site }), {
    headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
