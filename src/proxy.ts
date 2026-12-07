import { NextResponse, type NextRequest } from "next/server";
import { readHostConfig } from "@/lib/auth/config";
import { CLOSED_ROBOTS_TXT, routeByHost } from "@/lib/auth/hosts";
import { updateSession } from "@/lib/auth/proxy-session";

/**
 * Proxy Next.js 16 (remplace middleware.ts) : rafraîchit la session Supabase à chaque
 * requête concernée et redirige vers /connexion?suivant=… toute page non publique sans
 * session. Contrôle optimiste uniquement : l'autorisation réelle (compte actif, rôle,
 * double facteur du propriétaire) est faite côté serveur par requireUser()/requireOwner().
 * Liste des chemins publics : src/lib/auth/paths.ts (isPublicPath, testée).
 *
 * Cookies de session : HttpOnly, SameSite=Lax, Secure hors développement local
 * (src/lib/auth/cookie-options.ts).
 *
 * Connexion de test (tests de bout en bout et démonstration locale, src/lib/auth/e2e.ts) :
 * hors production uniquement, avec APP_ENV=test et E2E_AUTH_USER_ID, les requêtes passent sans
 * session Supabase et /deconnexion renvoie vers /connexion. La garde lit littéralement
 * process.env.NODE_ENV : dans une application construite par `next build`, ce chemin est du
 * code mort.
 *
 * Deux adresses (CRM_URL renseignée) : le CRM et le site sont séparés avant toute lecture de
 * session (src/lib/auth/hosts.ts, testé) ; l'adresse du CRM n'est jamais indexée.
 */
export async function proxy(request: NextRequest) {
  const decision = routeByHost(readHostConfig(), { host: request.headers.get("host"), pathname: request.nextUrl.pathname, search: request.nextUrl.search });
  if (decision.action === "redirect") return NextResponse.redirect(decision.location, decision.status);
  if (decision.action === "robots_closed") {
    return new NextResponse(CLOSED_ROBOTS_TXT, { headers: { "content-type": "text/plain; charset=utf-8", "X-Robots-Tag": "noindex, nofollow" } });
  }
  const response = await updateSession(request);
  if (decision.noindex) response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}

export const config = {
  matcher: [
    /*
     * Tout sauf :
     * - _next/static, _next/image (fichiers du framework), favicon.ico, manifeste ;
     *   (robots.txt passe par le proxy : fermé sur l'adresse du CRM) ;
     * - webhooks et Inngest (appels serveur à serveur, sans cookies de session) ;
     * - fichiers statiques usuels (images, polices, vidéos du site dans public/videos).
     */
    "/((?!_next/static|_next/image|favicon\\.ico|manifest\\.webmanifest|api/webhooks/|api/inngest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?|mp4|webm)$).*)",
  ],
};
