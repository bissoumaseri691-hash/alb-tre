/**
 * Options imposées aux cookies de session Supabase écrits par le serveur.
 *
 * Vérifié dans le code de @supabase/ssr 0.12.7 (src/cookies.ts, src/utils/constants.ts) :
 * - chaque cookie (jeton de session découpé en morceaux, vérificateur PKCE, suppressions)
 *   passe par NOTRE `setAll(cookies, en-têtes)` avec, pour chacun,
 *   `options = { ...DEFAULT_COOKIE_OPTIONS, ...cookieOptions, maxAge }` ;
 * - `DEFAULT_COOKIE_OPTIONS = { path: "/", sameSite: "lax", httpOnly: false, maxAge: 400 jours }` :
 *   par défaut les cookies sont LISIBLES en JavaScript, car le client navigateur de Supabase
 *   doit pouvoir les lire (guide Supabase « Advanced guide » : HttpOnly « n'est pas nécessaire »).
 *
 * Ici, tous les parcours d'authentification sont côté serveur (Server Actions, Route Handlers,
 * proxy) : aucun script du navigateur n'a besoin du jeton. On impose donc `HttpOnly` (un script
 * injecté ne peut pas voler la session), `SameSite=Lax` et `Secure` hors développement local.
 * Deux niveaux : `cookieOptions` passé à `createServerClient`, ET réécriture au moment d'écrire
 * chaque cookie (`hardenAuthCookieOptions`), pour ne pas dépendre du comportement de la librairie.
 *
 * Conséquence : `createSupabaseBrowserClient()` ne voit plus la session (voir browser.ts).
 * Pas d'import `server-only` : ce fichier est aussi compilé avec le proxy.
 */
import type { CookieOptions } from "@supabase/ssr";
import { env, type Env } from "@/lib/env";

/** Attributs imposés à tout cookie de session. */
export type AuthCookieOptions = {
  httpOnly: true;
  sameSite: "lax";
  secure: boolean;
};

export type AuthCookieEnv = {
  appEnv: Env["APP_ENV"];
  appUrl: string;
};

/**
 * `Secure` (cookie envoyé uniquement en HTTPS) : toujours en production et en staging, même si
 * APP_URL est mal renseignée ; ailleurs seulement si l'application est servie en HTTPS.
 * En développement local (http://localhost), un cookie `Secure` serait refusé par Safari.
 */
export function shouldUseSecureCookies(e: AuthCookieEnv): boolean {
  if (e.appEnv === "production" || e.appEnv === "staging") return true;
  return e.appUrl.trim().toLowerCase().startsWith("https://");
}

/** Attributs imposés, calculés à partir de l'environnement (pur, testé). */
export function buildAuthCookieOptions(e: AuthCookieEnv): AuthCookieOptions {
  return { httpOnly: true, sameSite: "lax", secure: shouldUseSecureCookies(e) };
}

/** Attributs imposés pour l'environnement courant (lu via src/lib/env.ts). */
export function getAuthCookieOptions(): AuthCookieOptions {
  const e = env();
  return buildAuthCookieOptions({ appEnv: e.APP_ENV, appUrl: e.APP_URL });
}

/**
 * Options finales d'un cookie de session : celles de la librairie (chemin, durée de vie,
 * `maxAge: 0` pour une suppression…) avec `httpOnly`, `sameSite` et `secure` IMPOSÉS, quelle
 * que soit la valeur reçue. Ne modifie pas l'objet reçu.
 */
export function hardenAuthCookieOptions(
  options: CookieOptions | null | undefined,
  forced: AuthCookieOptions,
): CookieOptions {
  return { path: "/", ...(options ?? {}), httpOnly: true, sameSite: "lax", secure: forced.secure };
}
