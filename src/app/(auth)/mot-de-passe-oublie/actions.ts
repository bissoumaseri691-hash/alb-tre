"use server";

import { env } from "@/lib/env";
import { requestPasswordReset } from "@/lib/auth/flows";
import { createSupabaseServerClient } from "@/lib/auth/supabase-server";
import { resetThrottle } from "@/lib/auth/throttle";

export type ForgotPasswordState = { error: string | null; message: string | null };

/** Demande d'email de réinitialisation : même réponse que le compte existe ou non. */
export async function forgotPasswordAction(_prev: ForgotPasswordState, formData: FormData): Promise<ForgotPasswordState> {
  const supabase = await createSupabaseServerClient();
  const result = await requestPasswordReset(
    { auth: supabase.auth, appUrl: env().APP_URL, throttle: await resetThrottle() },
    { email: formData.get("email") },
  );
  return result.ok ? { error: null, message: result.message } : { error: result.error, message: null };
}
