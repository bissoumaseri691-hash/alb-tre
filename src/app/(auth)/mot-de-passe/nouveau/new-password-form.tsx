"use client";

import { useActionState } from "react";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/auth/password-policy";
import { Field, FormError, SubmitButton } from "../../_components/ui";
import { newPasswordAction, type NewPasswordState } from "./actions";

const initialState: NewPasswordState = { error: null };

export function NewPasswordForm({ email }: { email: string }) {
  const [state, formAction, pending] = useActionState(newPasswordAction, initialState);
  return (
    <form action={formAction} className="space-y-5">
      {/* Aide les gestionnaires de mots de passe à associer le nouveau mot de passe au compte. */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <FormError message={state.error} />
      <Field
        id="password"
        name="password"
        type="password"
        label="Nouveau mot de passe"
        hint={`Au moins ${PASSWORD_MIN_LENGTH} caractères. Une phrase de passe est idéale.`}
        autoComplete="new-password"
        minLength={PASSWORD_MIN_LENGTH}
        maxLength={PASSWORD_MAX_LENGTH}
        required
        error={Boolean(state.error)}
      />
      <Field
        id="confirmation"
        name="confirmation"
        type="password"
        label="Confirmer le mot de passe"
        autoComplete="new-password"
        minLength={PASSWORD_MIN_LENGTH}
        maxLength={PASSWORD_MAX_LENGTH}
        required
        error={Boolean(state.error)}
      />
      <SubmitButton pending={pending} pendingLabel="Enregistrement…">
        Enregistrer le mot de passe
      </SubmitButton>
    </form>
  );
}
