/**
 * Éléments de formulaire des pages publiques (/demande, /completer/…) : libellé, aide et erreur
 * reliés au champ (`aria-describedby`, `aria-invalid`), cibles tactiles de 44 px au moins,
 * contour de focus visible. Sans état : utilisables dans un composant client comme serveur.
 */
import type { ReactNode, Ref } from "react";

export const inputClass =
  "block min-h-11 w-full rounded-card border border-input bg-card px-3 py-2.5 text-base text-foreground shadow-sm " +
  "placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring " +
  "aria-[invalid=true]:border-danger";

export const buttonClass =
  "inline-flex min-h-11 w-full items-center justify-center rounded-card bg-brand px-5 py-3 text-base font-semibold " +
  "text-brand-foreground shadow-sm transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 " +
  "focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-70 sm:w-auto";

export type FieldIds = { id: string; describedBy: string | undefined; invalid: boolean };

/** Identifiants d'un champ : `aria-describedby` pointe vers l'aide et l'erreur affichées. */
export function fieldIds(name: string, p: { hint?: ReactNode; error?: string }): FieldIds {
  const ids = [p.hint ? `${name}-aide` : null, p.error ? `${name}-erreur` : null].filter(Boolean);
  return { id: `champ-${name}`, describedBy: ids.length > 0 ? ids.join(" ") : undefined, invalid: Boolean(p.error) };
}

export function Field(p: {
  name: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  optional?: boolean;
  children: (ids: FieldIds) => ReactNode;
}) {
  const ids = fieldIds(p.name, p);
  return (
    <div className="space-y-1.5">
      <label htmlFor={ids.id} className="block font-medium">
        {p.label}
        {p.optional ? <span className="font-normal text-muted-foreground"> (facultatif)</span> : null}
      </label>
      {p.hint ? (
        <p id={`${p.name}-aide`} className="text-sm text-muted-foreground">
          {p.hint}
        </p>
      ) : null}
      {p.children(ids)}
      <FieldError name={p.name} error={p.error} />
    </div>
  );
}

export function FieldError({ name, error }: { name: string; error?: string }) {
  if (!error) return null;
  return (
    <p id={`${name}-erreur`} className="text-sm font-medium text-danger">
      {error}
    </p>
  );
}

/** Groupe de boutons radio (choix exclusif) dans un `fieldset` légendé. */
export function RadioGroup(p: {
  name: string;
  legend: ReactNode;
  options: ReadonlyArray<{ value: string; label: string; description?: string }>;
  value: string | undefined;
  onChange?: (value: string) => void;
  error?: string;
  hint?: ReactNode;
  optional?: boolean;
}) {
  const ids = fieldIds(p.name, p);
  return (
    <fieldset id={ids.id} className="space-y-2" aria-describedby={ids.describedBy} aria-invalid={ids.invalid || undefined}>
      <legend className="font-medium">
        {p.legend}
        {p.optional ? <span className="font-normal text-muted-foreground"> (facultatif)</span> : null}
      </legend>
      {p.hint ? (
        <p id={`${p.name}-aide`} className="text-sm text-muted-foreground">
          {p.hint}
        </p>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        {p.options.map((option) => (
          <label
            key={option.value}
            className="flex min-h-11 cursor-pointer items-start gap-3 rounded-card border border-input bg-card px-3 py-2.5 has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring"
          >
            <input
              type="radio"
              name={p.name}
              value={option.value}
              {...(p.onChange
                ? { checked: p.value === option.value, onChange: () => p.onChange?.(option.value) }
                : { defaultChecked: p.value === option.value })}
              className="mt-1 size-4 accent-[var(--brand)]"
            />
            <span>
              <span className="block">{option.label}</span>
              {option.description ? (
                <span className="block text-sm text-muted-foreground">{option.description}</span>
              ) : null}
            </span>
          </label>
        ))}
      </div>
      <FieldError name={p.name} error={p.error} />
    </fieldset>
  );
}

/** Encadré d'erreur générale, avec la liste des champs à corriger (liens vers chaque champ). */
export function ErrorSummary({
  message,
  errors,
  innerRef,
}: {
  message: string | null;
  errors: ReadonlyArray<{ name: string; label: string; error: string }>;
  innerRef?: Ref<HTMLDivElement>;
}) {
  if (!message && errors.length === 0) return null;
  return (
    <div
      ref={innerRef}
      tabIndex={-1}
      role="alert"
      className="space-y-2 rounded-card border border-danger bg-danger-soft px-4 py-3 text-danger-strong focus:outline-none"
    >
      {message ? <p className="font-semibold">{message}</p> : null}
      {errors.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {errors.map((e) => (
            <li key={e.name}>
              <a href={`#champ-${e.name}`} className="underline">
                {e.label}
              </a>{" "}
              : {e.error}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4 rounded-card border border-border bg-card p-4 sm:p-6">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}
