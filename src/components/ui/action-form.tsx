"use client";

import { startTransition, useActionState, useEffect, useRef, type ReactNode } from "react";
import { cn } from "./cn";
import { ActionFeedback } from "./feedback";
import { SubmitButton } from "./submit-button";
import type { ButtonVariant } from "./button";

/** Résultat d'une action serveur du tableau de bord (même forme que `ActionResult`). */
export type FormActionResult =
  | { ok: true; message?: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

export type FormAction = (previous: FormActionResult | null, form: FormData) => Promise<FormActionResult>;

/**
 * Formulaire relié à une action serveur (`useActionState`) : bouton d'envoi animé, résultat
 * affiché sous le bouton, erreurs par champ listées. Les champs ne sont PAS vidés en cas
 * d'erreur (pas de réinitialisation automatique) ; `resetOnSuccess` les vide après un succès.
 */
export function ActionForm({
  action,
  submitLabel,
  pendingLabel,
  submitVariant = "primary",
  resetOnSuccess,
  className,
  children,
}: {
  action: FormAction;
  submitLabel: ReactNode;
  pendingLabel?: string;
  submitVariant?: ButtonVariant;
  resetOnSuccess?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [state, formAction] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (resetOnSuccess && state?.ok) ref.current?.reset();
  }, [state, resetOnSuccess]);

  const fieldErrors = state && !state.ok && state.fieldErrors ? Object.values(state.fieldErrors).filter(Boolean) : [];

  return (
    <form
      ref={ref}
      className={cn("flex flex-col gap-4", className)}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => formAction(data));
      }}
    >
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton variant={submitVariant} pendingLabel={pendingLabel}>
          {submitLabel}
        </SubmitButton>
        <ActionFeedback state={state} />
      </div>
      {fieldErrors.length > 0 ? (
        <ul className="list-disc pl-5 text-sm text-danger-strong">
          {fieldErrors.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      ) : null}
    </form>
  );
}
