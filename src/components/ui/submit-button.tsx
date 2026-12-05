"use client";

import { useFormStatus } from "react-dom";
import { Button, type ButtonProps } from "./button";
import { Spinner } from "./icons";

export type SubmitButtonProps = Omit<ButtonProps, "type"> & {
  /** Texte affiché pendant l'envoi (par défaut, le texte normal). */
  pendingLabel?: string;
};

/** Bouton d'envoi d'un formulaire : désactivé et animé pendant l'envoi (`useFormStatus`). */
export function SubmitButton({ children, pendingLabel, disabled, variant = "primary", ...props }: SubmitButtonProps) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant={variant} disabled={disabled || pending} aria-busy={pending || undefined} {...props}>
      {pending ? <Spinner /> : null}
      {pending && pendingLabel ? pendingLabel : children}
    </Button>
  );
}
