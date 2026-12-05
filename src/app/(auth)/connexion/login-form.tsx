"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Field, FormError, FormNotice, SubmitButton } from "../_components/ui";
import { loginAction, type LoginState } from "./actions";

const initialState: LoginState = { error: null, email: "" };

export function LoginForm({ suivant, notice }: { suivant: string; notice: string | null }) {
  const [state, formAction, pending] = useActionState(loginAction, initialState);
  return (
    <form action={formAction} className="space-y-5">
      <input type="hidden" name="suivant" value={suivant} />
      {state.error ? <FormError message={state.error} /> : <FormNotice message={notice} />}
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
        defaultValue={state.email}
        error={Boolean(state.error)}
      />
      <Field
        id="password"
        name="password"
        type="password"
        label="Mot de passe"
        autoComplete="current-password"
        required
        error={Boolean(state.error)}
      />
      <SubmitButton pending={pending} pendingLabel="Connexion…">
        Se connecter
      </SubmitButton>
      <p className="text-center text-sm">
        <Link
          href="/mot-de-passe-oublie"
          className="font-medium text-teal-800 underline underline-offset-4 hover:text-teal-950 dark:text-teal-300"
        >
          Mot de passe oublié ?
        </Link>
      </p>
    </form>
  );
}
