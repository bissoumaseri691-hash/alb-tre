import { NextResponse, type NextRequest } from "next/server";
import { completeEmailLink } from "@/lib/auth/flows";
import { createSupabaseServerClient } from "@/lib/auth/supabase-server";

/**
 * Retour des liens envoyés par Supabase Auth (réinitialisation du mot de passe, invitation).
 *
 * Modèles d'email à configurer dans Supabase (Authentication > Emails), recommandés pour
 * le rendu serveur (fonctionne même si le lien est ouvert sur un autre appareil) :
 *   Reset password : {{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=recovery&suivant=/mot-de-passe/nouveau
 *   Invite user    : {{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=invite&suivant=/mot-de-passe/nouveau
 * Le flux PKCE par défaut (`?code=…`, même navigateur) est aussi accepté.
 */
export async function GET(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const target = await completeEmailLink({ auth: supabase.auth }, request.nextUrl.searchParams);
  const response = NextResponse.redirect(new URL(target, request.url), 303);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
