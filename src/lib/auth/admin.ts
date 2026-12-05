import "server-only";
import { createClient } from "@supabase/supabase-js";
import { requireEnv } from "@/lib/env";
import { getSupabasePublicConfig } from "./config";

/**
 * Client d'administration Supabase (clé SECRÈTE `SUPABASE_SECRET_KEY`) : serveur et scripts
 * uniquement, contourne RLS et donne accès à l'API admin d'Auth. Jamais exposé au
 * navigateur, jamais journalisé. Sans session persistée.
 */
export function createSupabaseAdminClient() {
  const { url } = getSupabasePublicConfig();
  return createClient(url, requireEnv("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
