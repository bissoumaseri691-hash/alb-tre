"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { performLogin } from "@/lib/auth/flows";
import { DEFAULT_AFTER_LOGIN, HOME_PATH } from "@/lib/auth/paths";
import { createSupabaseServerClient } from "@/lib/auth/supabase-server";
import { loginThrottle } from "@/lib/auth/throttle";
import { findAppUserById } from "@/lib/auth/users";

export type LoginState = { error: string | null; email: string };

/** Connexion email + mot de passe. Erreur générique : aucune indication sur l'existence du compte. */
export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = formData.get("email");
  const supabase = await createSupabaseServerClient();
  const result = await performLogin(
    { auth: supabase.auth, loadUser: (id) => findAppUserById(getDb(), id), throttle: await loginThrottle(email) },
    { email, password: formData.get("password"), suivant: formData.get("suivant") },
  );
  if (!result.ok) {
    return { error: result.error, email: typeof email === "string" ? email.slice(0, 320) : "" };
  }
  // Aucune page précise demandée : chacun arrive sur son accueil (/accueil choisit selon les droits).
  redirect(result.redirectTo === DEFAULT_AFTER_LOGIN ? HOME_PATH : result.redirectTo);
}
