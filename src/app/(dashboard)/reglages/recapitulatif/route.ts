import { getDb } from "@/db";
import { requirePermission } from "@/lib/dashboard/context";
import { env } from "@/lib/env";
import { previewMorningRecap } from "@/lib/recap";

/**
 * Aperçu de l'email récapitulatif du matin (dernier créneau passé), tel qu'il partirait :
 * rien n'est envoyé ni écrit. Propriétaire uniquement (`settings:edit`), jamais mis en cache.
 * La page ne contient que du HTML statique : la politique de sécurité interdit tout script.
 */
export async function GET() {
  await requirePermission("settings:edit");
  const email = await previewMorningRecap(getDb(), env().APP_URL, new Date());
  return new Response(email.html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    },
  });
}
