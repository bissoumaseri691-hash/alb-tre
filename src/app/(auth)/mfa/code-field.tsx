import { Field } from "../_components/ui";

/** Champ du code à 6 chiffres (clavier numérique, remplissage automatique iOS/Android). */
export function CodeField({ error }: { error: boolean }) {
  return (
    <Field
      id="code"
      name="code"
      label="Code à 6 chiffres"
      hint="Le code change toutes les 30 secondes."
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9 ]{6,7}"
      maxLength={7}
      required
      // Page à champ unique : le focus direct évite une manipulation.
      autoFocus
      error={error}
    />
  );
}
