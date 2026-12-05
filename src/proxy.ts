import type { NextRequest } from "next/server";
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
 */
export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Tout sauf :
     * - _next/static, _next/image (fichiers du framework), favicon.ico, manifeste, robots ;
     * - webhooks et Inngest (appels serveur à serveur, sans cookies de session) ;
     * - fichiers statiques usuels (images, polices).
     */
    "/((?!_next/static|_next/image|favicon\\.ico|manifest\\.webmanifest|robots\\.txt|api/webhooks/|api/inngest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?)$).*)",
  ],
};
