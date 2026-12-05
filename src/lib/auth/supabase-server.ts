import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getSupabasePublicConfig } from "./config";
import { getAuthCookieOptions, hardenAuthCookieOptions } from "./cookie-options";

/**
 * Client Supabase côté serveur (Server Components, Server Actions, Route Handlers), lié
 * aux cookies de la requête. Toujours un NOUVEAU client par requête : ne jamais le partager.
 *
 * Doc Supabase (SSR Next.js, @supabase/ssr 0.12) : cookies `getAll` / `setAll` ; dans un
 * Server Component l'écriture des cookies est impossible et ignorée — c'est le proxy
 * (src/proxy.ts) qui rafraîchit la session.
 *
 * Cookies de session : `HttpOnly`, `SameSite=Lax`, `Secure` hors développement local —
 * imposés deux fois (option `cookieOptions` de la librairie, puis au moment d'écrire chaque
 * cookie). Voir cookie-options.ts.
 */
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();
  const { url, publishableKey } = getSupabasePublicConfig();
  const cookieOptions = getAuthCookieOptions();
  return createServerClient(url, publishableKey, {
    cookieOptions,
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, hardenAuthCookieOptions(options, cookieOptions));
          }
        } catch {
          // Appel depuis un Server Component : sans effet, le proxy rafraîchit la session.
        }
      },
    },
  });
}

export type SupabaseServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;
