import { createBrowserClient } from "@supabase/ssr";
import { getSupabasePublicConfig, type SupabasePublicConfig } from "./config";

/**
 * Client Supabase pour un composant client (« use client »).
 *
 * ATTENTION — ce client n'a PAS de session : les cookies de session sont `HttpOnly`
 * (cookie-options.ts), donc illisibles en JavaScript dans le navigateur. Pour lui,
 * l'utilisateur n'est jamais connecté (`getSession()`, `getUser()` et `getClaims()` ne
 * renvoient rien), et il ne rafraîchit ni ne ferme la session.
 *
 * - Ne JAMAIS l'utiliser pour un appel authentifié (lecture ou écriture de données, MFA,
 *   changement de mot de passe, déconnexion) : tout cela passe par le serveur — Server Actions
 *   et Route Handlers avec `createSupabaseServerClient()`, après `requireUser()` /
 *   `requireOwner()`.
 * - Ne pas y brancher `onAuthStateChange` pour piloter l'interface : l'état de connexion vient
 *   du serveur (`getCurrentUser()` transmis en props).
 * - Usage restant : appels publics sans session (aucun aujourd'hui). L'export est conservé
 *   pour le contrat du module.
 *
 * Dans le navigateur, `process.env` n'est pas lisible par src/lib/env.ts : passez la
 * configuration publique obtenue côté serveur (`getSupabasePublicConfig()` dans un Server
 * Component, transmise en props). Sans argument, la configuration est lue via env.ts
 * (rendu serveur, tests).
 */
export function createSupabaseBrowserClient(config: SupabasePublicConfig = getSupabasePublicConfig()) {
  return createBrowserClient(config.url, config.publishableKey);
}
