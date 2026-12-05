"use client";

import { useActionState } from "react";
import { confirmUnsubscribe } from "./actions";
import { INITIAL_UNSUBSCRIBE_STATE } from "./state";

/** Bouton de confirmation : la désinscription n'est enregistrée qu'à l'envoi du formulaire (POST). */
export function UnsubscribeForm({ token, companyName }: { token: string; companyName: string }) {
  const [state, formAction, pending] = useActionState(confirmUnsubscribe, INITIAL_UNSUBSCRIBE_STATE);

  if (state.status === "ok") {
    return (
      <div role="status" className="space-y-2 rounded-card border border-success bg-success-soft px-4 py-4 text-success">
        <p className="font-semibold">C&apos;est noté, votre désinscription est enregistrée.</p>
        <p className="text-sm">
          Vous ne recevrez plus de messages automatiques de {companyName}{" "}
          {state.kind === "email" ? "à l'adresse" : "au numéro"} {state.masked}. Merci, et bonne journée.
        </p>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="t" value={token} />
      {state.status === "erreur" ? (
        <p role="alert" className="rounded-card border border-danger bg-danger-soft px-3 py-2 text-sm text-danger">
          {state.message}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        aria-disabled={pending}
        className="inline-flex w-full items-center justify-center rounded-card bg-brand px-4 py-3 text-base font-semibold text-brand-foreground shadow-sm transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-70 sm:w-auto"
      >
        {pending ? "Enregistrement…" : "Confirmer ma désinscription"}
      </button>
    </form>
  );
}
