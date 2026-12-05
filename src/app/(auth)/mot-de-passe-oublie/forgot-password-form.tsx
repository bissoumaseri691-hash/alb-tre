"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Field, FormError, FormNotice, SubmitButton } from "../_components/ui";
import { forgotPasswordAction, type ForgotPasswordState } from "./actions";

const initialState: ForgotPasswordState = { error: null, message: null };

export function ForgotPasswordForm() {
  const [state, formAction, pending] = useActionState(forgotPasswordAction, initialState);
  return (
    <form action={formAction} className="space-y-5">
      <FormError message={state.error} />
      <FormNotice message={state.message} />
      <Field
        id="email"
        name="email"
        type="email"
        label="Adresse email"
        autoComplete="username"
        inputMode="email"
        autoCapitalize="none"
        spellCheck={false}
        required
      />
      <SubmitButton pending={pending} pendingLabel="Envoi…">
        Recevoir le lien
      </SubmitButton>
      <p className="text-center text-sm">
        <Link
          href="/connexion"
          className="font-medium text-teal-800 underline underline-offset-4 hover:text-teal-950 dark:text-teal-300"
        >
          Retour à la connexion
        </Link>
      </p>
    </form>
  );
}
