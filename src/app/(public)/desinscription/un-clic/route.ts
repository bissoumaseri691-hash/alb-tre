import type { NextRequest } from "next/server";
import { getDb } from "@/db";
import { env } from "@/lib/env";
import { processUnsubscribe, UNSUBSCRIBE_PATH } from "@/lib/messaging/unsubscribe";
import { captureError } from "@/lib/observability";

/**
 * Désinscription « en un clic » (RFC 8058) : les messageries envoient
 * `POST <List-Unsubscribe>` avec le corps `List-Unsubscribe=One-Click`, sans cookie ni
 * redirection. L'autorisation est le jeton signé de l'URL (but « desinscription »).
 */

const TEXT_HEADERS = { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" };

export async function POST(request: NextRequest): Promise<Response> {
  const token = request.nextUrl.searchParams.get("t");
  try {
    const result = await processUnsubscribe(getDb(), token, { source: "lien_desinscription_un_clic" });
    if (!result.ok) return new Response("Lien de désinscription invalide ou expiré.", { status: 400, headers: TEXT_HEADERS });
    return new Response("Désinscription enregistrée.", { status: 200, headers: TEXT_HEADERS });
  } catch (err) {
    captureError(err, { source: "desinscription", etape: "un-clic" });
    return new Response("Désinscription momentanément impossible, merci de réessayer.", { status: 500, headers: TEXT_HEADERS });
  }
}

/** Ouvert dans un navigateur : aucune action sur GET, on affiche la page de confirmation. */
export function GET(request: NextRequest): Response {
  const target = new URL(UNSUBSCRIBE_PATH, env().APP_URL);
  const token = request.nextUrl.searchParams.get("t");
  if (token) target.searchParams.set("t", token);
  return Response.redirect(target, 303);
}
