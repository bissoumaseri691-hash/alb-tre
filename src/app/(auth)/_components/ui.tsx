/**
 * Éléments d'interface partagés des pages d'authentification (mobile d'abord, accessibles).
 * Composants sans état : utilisables côté serveur comme côté client.
 */
import type { ComponentProps, ReactNode } from "react";

export function PageTitle({ title, description }: { title: string; description?: ReactNode }) {
  return (
    <header className="mb-6 space-y-2">
      <h1 className="font-display text-[1.75rem] leading-tight font-medium text-foreground">{title}</h1>
      {description ? <p className="text-sm leading-6 text-muted-foreground">{description}</p> : null}
    </header>
  );
}

type FieldProps = Omit<ComponentProps<"input">, "id" | "className"> & {
  id: string;
  label: string;
  hint?: string;
  error?: boolean;
};

export function Field({ id, label, hint, error, ...input }: FieldProps) {
  const hintId = hint ? `${id}-aide` : undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-foreground">
        {label}
      </label>
      <input
        id={id}
        aria-describedby={hintId}
        aria-invalid={error ? true : undefined}
        className="block w-full rounded-lg border border-control bg-card px-3 py-2.5 text-base text-foreground shadow-sm outline-none transition placeholder:text-muted-foreground focus:border-brand-ink focus:ring-2 focus:ring-brand-ink/30 aria-[invalid=true]:border-danger"
        {...input}
      />
      {hint ? (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function SubmitButton({ pending, children, pendingLabel }: { pending: boolean; children: ReactNode; pendingLabel: string }) {
  return (
    <button
      type="submit"
      disabled={pending}
      aria-disabled={pending}
      className="inline-flex w-full items-center justify-center rounded-lg bg-brand px-4 py-3 text-base font-semibold text-brand-foreground shadow-sm transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-70"
    >
      {pending ? pendingLabel : children}
    </button>
  );
}

/** Message d'erreur annoncé par les lecteurs d'écran. */
export function FormError({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-strong"
    >
      {message}
    </p>
  );
}

/** Message d'information (succès, consigne). */
export function FormNotice({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return (
    <p
      role="status"
      className="rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground"
    >
      {message}
    </p>
  );
}

/** Déconnexion : formulaire POST vers le Route Handler /deconnexion (jamais un lien GET). */
export function SignOutForm({ label = "Se déconnecter" }: { label?: string }) {
  return (
    <form action="/deconnexion" method="post" className="mt-6 text-center">
      <button
        type="submit"
        className="text-sm font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground"
      >
        {label}
      </button>
    </form>
  );
}
