/**
 * Rafraîchissement de la session Supabase et garde « optimiste » exécutés par src/proxy.ts.
 *
 * Conforme au guide Supabase SSR pour Next.js 16 (proxy.ts) :
 * - client serveur créé pour CHAQUE requête, cookies `getAll` / `setAll` ;
 * - aucun code entre la création du client et `auth.getClaims()` ;
 * - on renvoie la réponse construite par `setAll` (ou on recopie ses cookies et en-têtes
 *   anti-cache sur toute autre réponse, ex. une redirection).
 *
 * Ce contrôle ne fait que vérifier qu'une session valide existe : rôle, compte actif et
 * double facteur sont vérifiés côté serveur (`requireUser()` / `requireOwner()`).
 *
 * Cookies de session : `HttpOnly`, `SameSite=Lax`, `Secure` hors développement local, imposés
 * à chaque écriture (cookie-options.ts).
 *
 * Connexion de test (e2e.ts — hors production, APP_ENV=test et E2E_AUTH_USER_ID) : aucune
 * session Supabase n'existe ; le proxy laisse passer les requêtes (l'utilisateur est vérifié
 * côté serveur par `requireUser()`), et `/deconnexion` renvoie simplement vers `/connexion`.
 *
 * Pas d'import `server-only` ici : le proxy est compilé à part.
 */
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { readSupabasePublicConfig, type SupabasePublicConfig } from "./config";
import { getAuthCookieOptions, hardenAuthCookieOptions, type AuthCookieOptions } from "./cookie-options";
import { getE2eUserId } from "./e2e";
import { isLogoutPath, isPublicPath, LOGIN_PATH, loginPath } from "./paths";

type CookieToSet = { name: string; value: string; options: CookieOptions };

export type ProxyCookieMethods = {
  getAll(): Array<{ name: string; value: string }>;
  setAll(cookiesToSet: CookieToSet[], headers: Record<string, string>): void;
};

/** Sous-ensemble du client Supabase utilisé par le proxy (remplaçable en test). */
export type ProxyAuthClient = {
  auth: { getClaims(): Promise<{ data: { claims: unknown } | null; error: unknown }> };
};

export type ProxyClientFactory = (
  config: SupabasePublicConfig,
  cookies: ProxyCookieMethods,
  cookieOptions: AuthCookieOptions,
) => ProxyAuthClient;

/** Vrai client : les attributs imposés sont aussi passés à la librairie (`cookieOptions`). */
export const createProxySupabaseClient: ProxyClientFactory = (config, cookies, cookieOptions) =>
  createServerClient(config.url, config.publishableKey, { cookies, cookieOptions });

export type UpdateSessionDeps = {
  /** `undefined` : lue via env.ts ; `null` : Supabase non configuré. */
  config?: SupabasePublicConfig | null;
  createClient?: ProxyClientFactory;
  /** Attributs imposés aux cookies de session ; `undefined` : calculés depuis env.ts. */
  cookieOptions?: AuthCookieOptions;
  /**
   * Utilisateur de la connexion de test (e2e.ts). `undefined` : résolu par `getE2eUserId()`
   * (toujours `null` en production) ; `null` : crochet inactif.
   */
  e2eUserId?: string | null;
};

/** Recopie cookies de session et en-têtes anti-cache d'une réponse vers une autre. */
function carryOver(from: NextResponse, to: NextResponse, headers: Record<string, string>): NextResponse {
  for (const cookie of from.cookies.getAll()) to.cookies.set(cookie);
  for (const [key, value] of Object.entries(headers)) to.headers.set(key, value);
  return to;
}

function unauthenticated(request: NextRequest, response: NextResponse, headers: Record<string, string>): NextResponse {
  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith("/api/")) {
    return carryOver(response, NextResponse.json({ error: "non_authentifie" }, { status: 401 }), headers);
  }
  const target = new URL(loginPath(`${pathname}${search}`), request.url);
  // 303 pour une soumission (POST…) afin que le navigateur suive en GET.
  const status = request.method === "GET" || request.method === "HEAD" ? 307 : 303;
  return carryOver(response, NextResponse.redirect(target, status), headers);
}

/**
 * Connexion de test active : pas de session Supabase à lire ni à rafraîchir. La requête
 * continue (contrôle réel côté serveur) ; la déconnexion n'a rien à fermer.
 */
function passThroughForE2e(request: NextRequest): NextResponse {
  if (isLogoutPath(request.nextUrl.pathname)) {
    const response = NextResponse.redirect(new URL(LOGIN_PATH, request.url), 303);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
  return NextResponse.next({ request });
}

export async function updateSession(request: NextRequest, deps: UpdateSessionDeps = {}): Promise<NextResponse> {
  const e2eUserId = deps.e2eUserId === undefined ? getE2eUserId() : deps.e2eUserId;
  if (e2eUserId) return passThroughForE2e(request);

  const isPublic = isPublicPath(request.nextUrl.pathname);
  let response = NextResponse.next({ request });
  const cacheHeaders: Record<string, string> = {};

  const config = deps.config === undefined ? readSupabasePublicConfig() : deps.config;
  if (!config) {
    // Supabase non configuré : on échoue « fermé » pour tout ce qui n'est pas public.
    return isPublic ? response : unauthenticated(request, response, cacheHeaders);
  }

  const cookieOptions = deps.cookieOptions ?? getAuthCookieOptions();
  const supabase = (deps.createClient ?? createProxySupabaseClient)(
    config,
    {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          // HttpOnly / SameSite / Secure imposés, quelles que soient les options reçues.
          response.cookies.set(name, value, hardenAuthCookieOptions(options, cookieOptions));
        }
        for (const [key, value] of Object.entries(headers ?? {})) {
          response.headers.set(key, value);
          cacheHeaders[key] = value;
        }
      },
    },
    cookieOptions,
  );

  // Ne rien exécuter entre la création du client et getClaims() (recommandation Supabase).
  let authenticated = false;
  try {
    const { data, error } = await supabase.auth.getClaims();
    authenticated = !error && Boolean(data?.claims);
  } catch {
    // Erreur réseau (JWKS) ou jeton illisible : on considère la session absente.
    authenticated = false;
  }

  if (authenticated || isPublic) return response;
  return unauthenticated(request, response, cacheHeaders);
}
