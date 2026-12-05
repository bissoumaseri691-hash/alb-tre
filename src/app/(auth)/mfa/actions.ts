"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { loadCompanyName } from "@/lib/auth/branding";
import { confirmTotpEnrollment, startTotpEnrollment, verifyTotpCode } from "@/lib/auth/flows";
import { loginPath } from "@/lib/auth/paths";
import { getAuthContext } from "@/lib/auth/session";
import { mfaThrottle } from "@/lib/auth/throttle";

export type EnrollmentState =
  | { status: "idle" }
  | { status: "ready"; factorId: string; qrCodeDataUrl: string; secret: string }
  | { status: "error"; error: string };

export type CodeState = { error: string | null };

/** Session obligatoire (aal1 suffit) ; sinon retour à la connexion. */
async function requireSession(suivant: FormDataEntryValue | null) {
  const { supabase, user } = await getAuthContext();
  if (!user) redirect(loginPath(typeof suivant === "string" ? suivant : null));
  return { supabase, user };
}

/** Étape 1 de l'enrôlement : création du facteur TOTP, renvoie QR code et secret. */
export async function startEnrollmentAction(_prev: EnrollmentState, formData: FormData): Promise<EnrollmentState> {
  const suivant = formData.get("suivant");
  const { supabase } = await requireSession(suivant);
  const issuer = await loadCompanyName(getDb);
  const result = await startTotpEnrollment({ mfa: supabase.auth.mfa }, { issuer, now: new Date(), suivant });
  if (result.kind === "redirect") redirect(result.to);
  if (result.kind === "error") return { status: "error", error: result.error };
  return { status: "ready", factorId: result.factorId, qrCodeDataUrl: result.qrCodeDataUrl, secret: result.secret };
}

/** Étape 2 de l'enrôlement : premier code valide → facteur vérifié, session en aal2. */
export async function confirmEnrollmentAction(_prev: CodeState, formData: FormData): Promise<CodeState> {
  const suivant = formData.get("suivant");
  const { supabase, user } = await requireSession(suivant);
  const result = await confirmTotpEnrollment(
    { mfa: supabase.auth.mfa, throttle: await mfaThrottle(user.id) },
    { factorId: formData.get("factorId"), code: formData.get("code"), suivant },
  );
  if (!result.ok) return { error: result.error };
  redirect(result.redirectTo);
}

/** Vérification du code à chaque connexion → session en aal2. */
export async function verifyCodeAction(_prev: CodeState, formData: FormData): Promise<CodeState> {
  const suivant = formData.get("suivant");
  const { supabase, user } = await requireSession(suivant);
  const result = await verifyTotpCode(
    { mfa: supabase.auth.mfa, throttle: await mfaThrottle(user.id) },
    { code: formData.get("code"), suivant },
  );
  if (!result.ok) return { error: result.error };
  redirect(result.redirectTo);
}
