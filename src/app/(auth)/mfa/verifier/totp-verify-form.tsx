"use client";

import { useActionState } from "react";
import { FormError, SubmitButton } from "../../_components/ui";
import { verifyCodeAction, type CodeState } from "../actions";
import { CodeField } from "../code-field";

const initialState: CodeState = { error: null };

export function TotpVerifyForm({ suivant }: { suivant: string }) {
  const [state, formAction, pending] = useActionState(verifyCodeAction, initialState);
  return (
    <form action={formAction} className="space-y-5">
      <input type="hidden" name="suivant" value={suivant} />
      <FormError message={state.error} />
      <CodeField error={Boolean(state.error)} />
      <SubmitButton pending={pending} pendingLabel="Vérification…">
        Valider
      </SubmitButton>
    </form>
  );
}
