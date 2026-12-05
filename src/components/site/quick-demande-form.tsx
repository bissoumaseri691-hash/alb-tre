"use client";

/**
 * Formulaire COURT du site vitrine : seulement ce qui est indispensable pour créer la demande
 * (type de client, nom, un moyen de contact, code postal, prestation, accord). Mêmes noms de
 * champs, même action serveur et mêmes protections que /demande (jeton signé, délai minimal,
 * pot de miel, limite par adresse IP) : la demande arrive dans le CRM comme une demande du site,
 * puis l'agent 1 demande au client ce qui manque (surface, date, adresse…).
 */
import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { submitDemandeAction } from "@/app/(site)/demande/actions";
import { OriginFields } from "./origin-fields";
import { ErrorSummary, Field, RadioGroup, inputClass } from "@/app/(public)/form-ui";
import {
  CLIENT_TYPE_OPTIONS,
  CONSENT_VALUE,
  DEMANDE_FIELDS,
  DEMANDE_FIELD_LABELS,
  FORM_TOKEN_FIELD,
  HONEYPOT_FIELD,
  type DemandeFormState,
} from "@/lib/forms/shared";

export function QuickDemandeForm({
  initialState,
  serviceOptions,
  defaultService,
  submitLabel = "Recevoir mon devis gratuit",
}: {
  initialState: DemandeFormState;
  /** Prestations proposées (réglage), calculées côté serveur avec `serviceOptionsFor`. */
  serviceOptions: ReadonlyArray<{ value: string; label: string }>;
  defaultService?: string;
  submitLabel?: string;
}) {
  const [state, formAction, pending] = useActionState(submitDemandeAction, initialState);
  const [clientType, setClientType] = useState(initialState.values.clientType ?? "particulier");
  const summaryRef = useRef<HTMLDivElement>(null);
  const errors = state.fieldErrors;
  const values = state.values;

  useEffect(() => {
    if (state.status === "erreur") summaryRef.current?.focus();
  }, [state]);

  const summary = DEMANDE_FIELDS.flatMap((name) =>
    errors[name] ? [{ name, label: DEMANDE_FIELD_LABELS[name], error: errors[name] }] : [],
  );

  return (
    <form action={formAction} noValidate className="space-y-4">
      <input type="hidden" name={FORM_TOKEN_FIELD} value={state.formToken} />
      <OriginFields />
      <div aria-hidden="true" className="absolute -left-[10000px] h-px w-px overflow-hidden">
        <label htmlFor="champ-sujet-interne-court">Ne pas remplir ce champ</label>
        <input id="champ-sujet-interne-court" type="text" name={HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" defaultValue="" />
      </div>

      <ErrorSummary message={state.status === "erreur" ? state.message : null} errors={summary} innerRef={summaryRef} />

      <Field name="service" label="Votre besoin" error={errors.service}>
        {(ids) => (
          <select
            id={ids.id}
            name="service"
            defaultValue={values.service ?? defaultService ?? ""}
            aria-describedby={ids.describedBy}
            aria-invalid={ids.invalid}
            className={inputClass}
          >
            <option value="" disabled>
              Choisir une prestation
            </option>
            {serviceOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
      </Field>

      <RadioGroup
        name="clientType"
        legend="Vous êtes"
        options={CLIENT_TYPE_OPTIONS}
        value={clientType}
        onChange={setClientType}
        error={errors.clientType}
      />

      {clientType === "pro" ? (
        <Field name="companyName" label={DEMANDE_FIELD_LABELS.companyName} error={errors.companyName}>
          {(ids) => (
            <input id={ids.id} name="companyName" autoComplete="organization" defaultValue={values.companyName ?? ""} aria-describedby={ids.describedBy} aria-invalid={ids.invalid} className={inputClass} />
          )}
        </Field>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="firstName" label={DEMANDE_FIELD_LABELS.firstName} error={errors.firstName}>
          {(ids) => (
            <input id={ids.id} name="firstName" autoComplete="given-name" defaultValue={values.firstName ?? ""} aria-describedby={ids.describedBy} aria-invalid={ids.invalid} className={inputClass} />
          )}
        </Field>
        <Field name="lastName" label={DEMANDE_FIELD_LABELS.lastName} error={errors.lastName}>
          {(ids) => (
            <input id={ids.id} name="lastName" autoComplete="family-name" defaultValue={values.lastName ?? ""} aria-describedby={ids.describedBy} aria-invalid={ids.invalid} className={inputClass} />
          )}
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="phone" label={DEMANDE_FIELD_LABELS.phone} error={errors.phone}>
          {(ids) => (
            <input id={ids.id} name="phone" type="tel" inputMode="tel" autoComplete="tel" defaultValue={values.phone ?? ""} aria-describedby={ids.describedBy} aria-invalid={ids.invalid} className={inputClass} />
          )}
        </Field>
        <Field name="email" label={DEMANDE_FIELD_LABELS.email} error={errors.email}>
          {(ids) => (
            <input id={ids.id} name="email" type="email" inputMode="email" autoComplete="email" defaultValue={values.email ?? ""} aria-describedby={ids.describedBy} aria-invalid={ids.invalid} className={inputClass} />
          )}
        </Field>
      </div>
      <p className="-mt-2 text-sm text-[#5B6670]">Un téléphone ou un email suffit.</p>

      <Field name="postcode" label={DEMANDE_FIELD_LABELS.postcode} error={errors.postcode}>
        {(ids) => (
          <input
            id={ids.id}
            name="postcode"
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={5}
            defaultValue={values.postcode ?? ""}
            aria-describedby={ids.describedBy}
            aria-invalid={ids.invalid}
            className={`${inputClass} sm:max-w-40`}
          />
        )}
      </Field>

      <div className="space-y-2">
        <label className="flex cursor-pointer items-start gap-3 text-sm">
          <input
            id="champ-consent"
            type="checkbox"
            name="consent"
            value={CONSENT_VALUE}
            defaultChecked={values.consent === CONSENT_VALUE && !errors.consent}
            aria-describedby={errors.consent ? "consent-erreur" : undefined}
            aria-invalid={Boolean(errors.consent)}
            className="mt-0.5 size-5 shrink-0 accent-[var(--brand)]"
          />
          <span>{state.consentText}</span>
        </label>
        {errors.consent ? (
          <p id="consent-erreur" className="text-sm font-medium text-danger">
            {errors.consent}
          </p>
        ) : null}
      </div>

      <button type="submit" disabled={pending} aria-disabled={pending} className="site-btn site-btn-primary w-full">
        {pending ? "Envoi en cours…" : submitLabel}
      </button>
      <p className="text-xs leading-relaxed text-[#5B6670]">
        Vos données servent uniquement à traiter votre demande.{" "}
        <Link href="/confidentialite" className="underline underline-offset-2">
          Politique de confidentialité
        </Link>
        . Vous préférez tout détailler (surface, date, photos) ?{" "}
        <Link href="/demande" className="underline underline-offset-2">
          Formulaire complet
        </Link>
        .
      </p>
    </form>
  );
}
