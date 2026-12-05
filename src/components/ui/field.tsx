import type { ReactNode } from "react";
import { cn } from "./cn";

/** Identifiants reliant un champ à son aide et à son erreur (`aria-describedby`). */
export function describedBy(id: string, p: { hint?: ReactNode; error?: string | null }): string | undefined {
  const ids = [p.hint ? `${id}-aide` : null, p.error ? `${id}-erreur` : null].filter(Boolean);
  return ids.length > 0 ? ids.join(" ") : undefined;
}

/**
 * Libellé, aide et erreur d'un champ. Le champ (enfant) doit porter `id={id}`,
 * `aria-describedby={describedBy(id, …)}` et `aria-invalid` quand il y a une erreur.
 */
export function Field({
  id,
  label,
  hint,
  error,
  required,
  optional,
  className,
  children,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  required?: boolean;
  optional?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className="label">
        {label}
        {required ? (
          <span className="field-required" aria-hidden="true">
            *
          </span>
        ) : null}
        {optional ? <span className="field-optional">(facultatif)</span> : null}
      </label>
      {children}
      {hint ? (
        <p id={`${id}-aide`} className="field-hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-erreur`} className={cn("field-error")}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
