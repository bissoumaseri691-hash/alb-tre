import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/auth/supabase-server";

function toLogin(request: NextRequest, info?: string): NextResponse {
  const url = new URL("/connexion", request.url);
  if (info) url.searchParams.set("info", info);
  const response = NextResponse.redirect(url, 303);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

/**
 * Déconnexion (POST uniquement : un lien GET pourrait être préchargé ou déclenché par un
 * site tiers). Ferme la session de cet appareil puis renvoie vers /connexion.
 */
export async function POST(request: NextRequest) {
  // Les cookies sont en SameSite=Lax : une soumission depuis un autre site arrive sans session.
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut({ scope: "local" });
  return toLogin(request, "deconnecte");
}

/** Un GET ne déconnecte pas : simple retour à la page de connexion. */
export function GET(request: NextRequest) {
  return toLogin(request);
}
