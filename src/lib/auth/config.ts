/**
 * Configuration publique Supabase (URL + clé publiable), lue via src/lib/env.ts.
 * La clé publiable n'est pas un secret ; la clé secrète n'est lue que par `admin.ts`.
 */
import { env, requireEnv } from "@/lib/env";
import { hostConfigFrom, type HostConfig } from "./hosts";

export type SupabasePublicConfig = { url: string; publishableKey: string };

/** Configuration ou `null` si Supabase n'est pas configuré (le proxy échoue alors « fermé »). */
export function readSupabasePublicConfig(): SupabasePublicConfig | null {
  const e = env();
  if (!e.NEXT_PUBLIC_SUPABASE_URL || !e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) return null;
  return { url: e.NEXT_PUBLIC_SUPABASE_URL, publishableKey: e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY };
}

/** Adresses du site et du CRM pour le proxy (null : une seule adresse). */
export function readHostConfig(): HostConfig | null {
  const e = env();
  return hostConfigFrom(e.APP_URL, e.CRM_URL);
}

/** Configuration obligatoire : lève une erreur explicite (nom de variable seulement) si absente. */
export function getSupabasePublicConfig(): SupabasePublicConfig {
  return {
    url: requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    publishableKey: requireEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
  };
}
