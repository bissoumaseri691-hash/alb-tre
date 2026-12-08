"use server";

import { redirect } from "next/navigation";
import { updatePassword } from "@/lib/auth/flows";
import { DEFAULT_AFTER_LOGIN, HOME_PATH, NEW_PASSWORD_PATH } from "@/lib/auth/paths";
import { getAuthContext, requireUser } from "@/lib/auth/session";

export type NewPasswordState = { error: string | null };

/**
 * Nouveau mot de passe pour l'utilisateur connecté (session issue du lien d'email ou session
 * normale). Même barrière que la page : le propriétaire doit être en aal2.
 */
export async function newPasswordAction(_prev: NewPasswordState, formData: FormData): Promise<NewPasswordState> {
  await requireUser({ suivant: NEW_PASSWORD_PATH });
  const { supabase } = await getAuthContext();
  const result = await updatePassword(
    { auth: supabase.auth },
    { password: formData.get("password"), confirmation: formData.get("confirmation") },
  );
  if (!result.ok) return { error: result.error };
  redirect(result.redirectTo === DEFAULT_AFTER_LOGIN ? HOME_PATH : result.redirectTo);
}
