"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import {
  CLIENT_TYPE_OPTIONS,
  CONSENT_VALUE,
  DEMANDE_FIELDS,
  DEMANDE_FIELD_LABELS,
  FORM_TOKEN_FIELD,
  HONEYPOT_FIELD,
  PHOTOS_FIELD,
  PHOTO_ACCEPT,
  SERVICE_OPTIONS,
  SOILING_OPTIONS,
  YES_NO_OPTIONS,
  checkPhotoSelection,
  describePhotoLimits,
  isFieldRelevantForService,
  type DemandeFormState,
} from "@/lib/forms/shared";
import { OriginFields } from "@/components/site/origin-fields";
import { ErrorSummary, Field, RadioGroup, Section, buttonClass, inputClass } from "@/app/(public)/form-ui";
import { submitDemandeAction } from "./actions";

/** `minDate` : plus petite date acceptée par le serveur (AAAA-MM-JJ), minimum du sélecteur de date. */
export function DemandeForm({
  initialState,
  minDate,
  serviceOptions = SERVICE_OPTIONS,
}: {
  initialState: DemandeFormState;
  minDate: string;
  /** Prestations proposées (réglage `collecte.prestationsProposees`) ; par défaut tout le catalogue. */
  serviceOptions?: ReadonlyArray<{ value: string; label: string }>;
}) {
  const [state, formAction, pending] = useActionState(submitDemandeAction, initialState);
  const [clientType, setClientType] = useState(initialState.values.clientType ?? "");
  const [service, setService] = useState(initialState.values.service ?? "");
  const [photoError, setPhotoError] = useState<string | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  const errors = state.fieldErrors;
  const values = state.values;

  // Après un envoi refusé, le résumé des erreurs reçoit le focus (lecteurs d'écran, mobile).
  useEffect(() => {
    if (state.status === "erreur") summaryRef.current?.focus();
  }, [state]);

  const summary = DEMANDE_FIELDS.flatMap((name) =>
    errors[name] ? [{ name, label: DEMANDE_FIELD_LABELS[name], error: errors[name] }] : [],
  );
  const showSurface = isFieldRelevantForService(service, "surface_m2");
  const showQuantity = isFieldRelevantForService(service, "quantite");
  const consentChecked = values.consent === CONSENT_VALUE && !errors.consent;

  return (
    <form action={formAction} noValidate className="space-y-6">
      <input type="hidden" name={FORM_TOKEN_FIELD} value={state.formToken} />
      <OriginFields />
      {/* Pot de miel : invisible et hors du parcours clavier ; une personne ne le remplit jamais. */}
      <div aria-hidden="true" className="absolute -left-[10000px] h-px w-px overflow-hidden">
        <label htmlFor="champ-sujet-interne">Ne pas remplir ce champ</label>
        <input id="champ-sujet-interne" type="text" name={HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" defaultValue="" />
      </div>

      <ErrorSummary message={state.status === "erreur" ? state.message : null} errors={summary} innerRef={summaryRef} />

      <Section title="Vous">
        <RadioGroup
          name="clientType"
          legend={DEMANDE_FIELD_LABELS.clientType}
          options={CLIENT_TYPE_OPTIONS}
          value={clientType}
          onChange={setClientType}
          error={errors.clientType}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field name="firstName" label={DEMANDE_FIELD_LABELS.firstName} error={errors.firstName}>
            {(ids) => (
              <input
                id={ids.id}
                name="firstName"
                type="text"
                autoComplete="given-name"
                maxLength={100}
                defaultValue={values.firstName}
                aria-describedby={ids.describedBy}
                aria-invalid={ids.invalid}
                className={inputClass}
              />
            )}
          </Field>
          <Field name="lastName" label={DEMANDE_FIELD_LABELS.lastName} error={errors.lastName}>
            {(ids) => (
              <input
                id={ids.id}
                name="lastName"
                type="text"
                autoComplete="family-name"
                maxLength={100}
                defaultValue={values.lastName}
                aria-describedby={ids.describedBy}
                aria-invalid={ids.invalid}
                className={inputClass}
              />
            )}
          </Field>
        </div>
        {clientType === "pro" ? (
          <Field name="companyName" label={DEMANDE_FIELD_LABELS.companyName} error={errors.companyName}>
            {(ids) => (
              <input
                id={ids.id}
                name="companyName"
                type="text"
                autoComplete="organization"
                maxLength={200}
                defaultValue={values.companyName}
                aria-describedby={ids.describedBy}
                aria-invalid={ids.invalid}
                className={inputClass}
              />
            )}
          </Field>
        ) : null}
        <p className="text-sm text-muted-foreground">Indiquez au moins un email ou un numéro de téléphone.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field name="email" label={DEMANDE_FIELD_LABELS.email} error={errors.email}>
            {(ids) => (
              <input
                id={ids.id}
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                maxLength={254}
                defaultValue={values.email}
                aria-describedby={ids.describedBy}
                aria-invalid={ids.invalid}
                className={inputClass}
              />
            )}
          </Field>
          <Field name="phone" label={DEMANDE_FIELD_LABELS.phone} error={errors.phone}>
            {(ids) => (
              <input
                id={ids.id}
                name="phone"
                type="tel"
                autoComplete="tel"
                maxLength={40}
                defaultValue={values.phone}
                aria-describedby={ids.describedBy}
                aria-invalid={ids.invalid}
                className={inputClass}
              />
            )}
          </Field>
        </div>
      </Section>

      <Section title="Lieu à nettoyer">
        <Field name="address" label={DEMANDE_FIELD_LABELS.address} error={errors.address} optional>
          {(ids) => (
            <input
              id={ids.id}
              name="address"
              type="text"
              autoComplete="street-address"
              maxLength={300}
              defaultValue={values.address}
              aria-describedby={ids.describedBy}
              aria-invalid={ids.invalid}
              className={inputClass}
            />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <Field name="postcode" label={DEMANDE_FIELD_LABELS.postcode} error={errors.postcode}>
            {(ids) => (
              <input
                id={ids.id}
                name="postcode"
                type="text"
                inputMode="numeric"
                autoComplete="postal-code"
                maxLength={6}
                defaultValue={values.postcode}
                aria-describedby={ids.describedBy}
                aria-invalid={ids.invalid}
                className={inputClass}
              />
            )}
          </Field>
          <Field name="city" label={DEMANDE_FIELD_LABELS.city} error={errors.city} optional>
            {(ids) => (
              <input
                id={ids.id}
                name="city"
                type="text"
                autoComplete="address-level2"
                maxLength={100}
                defaultValue={values.city}
                aria-describedby={ids.describedBy}
                aria-invalid={ids.invalid}
                className={inputClass}
              />
            )}
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            name="floor"
            label={DEMANDE_FIELD_LABELS.floor}
            hint="0 pour le rez-de-chaussée."
            error={errors.floor}
            optional
          >
            {(ids) => (
              <input
                id={ids.id}
                name="floor"
                type="text"
                inputMode="numeric"
                maxLength={20}
                defaultValue={values.floor}
                aria-describedby={ids.describedBy}
                aria-invalid={ids.invalid}
                className={inputClass}
              />
            )}
          </Field>
          <Field name="hasElevator" label={DEMANDE_FIELD_LABELS.hasElevator} error={errors.hasElevator} optional>
            {(ids) => (
              <select
                id={ids.id}
                name="hasElevator"
                defaultValue={values.hasElevator ?? ""}
                aria-describedby={ids.describedBy}
                aria-invalid={ids.invalid}
                className={inputClass}
              >
                <option value="">Non précisé</option>
                {YES_NO_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
      </Section>

      <Section title="Votre besoin">
        <Field name="service" label={DEMANDE_FIELD_LABELS.service} error={errors.service}>
          {(ids) => (
            <select
              id={ids.id}
              name="service"
              value={service}
              onChange={(e) => setService(e.target.value)}
              aria-describedby={ids.describedBy}
              aria-invalid={ids.invalid}
              className={inputClass}
            >
              <option value="">Choisissez une prestation</option>
              {serviceOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
        </Field>
        {showSurface || showQuantity ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {showSurface ? (
              <Field name="surfaceM2" label={DEMANDE_FIELD_LABELS.surfaceM2} error={errors.surfaceM2} optional>
                {(ids) => (
                  <input
                    id={ids.id}
                    name="surfaceM2"
                    type="text"
                    inputMode="decimal"
                    maxLength={20}
                    defaultValue={values.surfaceM2}
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    className={inputClass}
                  />
                )}
              </Field>
            ) : null}
            {showQuantity ? (
              <Field
                name="quantity"
                label={DEMANDE_FIELD_LABELS.quantity}
                hint="Nombre de places de canapé, de matelas ou de tapis."
                error={errors.quantity}
                optional
              >
                {(ids) => (
                  <input
                    id={ids.id}
                    name="quantity"
                    type="text"
                    inputMode="numeric"
                    maxLength={10}
                    defaultValue={values.quantity}
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    className={inputClass}
                  />
                )}
              </Field>
            ) : null}
          </div>
        ) : null}
        <RadioGroup
          name="soilingLevel"
          legend={DEMANDE_FIELD_LABELS.soilingLevel}
          options={SOILING_OPTIONS}
          value={values.soilingLevel}
          error={errors.soilingLevel}
          optional
        />
        <Field
          name="desiredDate"
          label={DEMANDE_FIELD_LABELS.desiredDate}
          hint="Laissez vide si vous n'avez pas de date précise."
          error={errors.desiredDate}
          optional
        >
          {(ids) => (
            <input
              id={ids.id}
              name="desiredDate"
              type="date"
              min={minDate}
              defaultValue={values.desiredDate}
              aria-describedby={ids.describedBy}
              aria-invalid={ids.invalid}
              className={inputClass}
            />
          )}
        </Field>
        <Field
          name="message"
          label={DEMANDE_FIELD_LABELS.message}
          hint="Accès, état des lieux, contraintes particulières…"
          error={errors.message}
          optional
        >
          {(ids) => (
            <textarea
              id={ids.id}
              name="message"
              rows={4}
              maxLength={2000}
              defaultValue={values.message}
              aria-describedby={ids.describedBy}
              aria-invalid={ids.invalid}
              className={inputClass}
            />
          )}
        </Field>
      </Section>

      <Section title="Photos">
        <Field
          name={PHOTOS_FIELD}
          label={DEMANDE_FIELD_LABELS.photos}
          hint={`Quelques photos nous aident à préparer votre devis. ${describePhotoLimits()}`}
          error={photoError ?? errors.photos}
          optional
        >
          {(ids) => (
            <input
              id={ids.id}
              name={PHOTOS_FIELD}
              type="file"
              multiple
              accept={PHOTO_ACCEPT}
              onChange={(e) => {
                const check = checkPhotoSelection(Array.from(e.target.files ?? []));
                setPhotoError(check.ok ? null : check.error);
              }}
              aria-describedby={ids.describedBy}
              aria-invalid={ids.invalid}
              className="block w-full text-base file:mr-3 file:min-h-11 file:rounded-card file:border file:border-input file:bg-muted file:px-4 file:py-2 file:font-medium"
            />
          )}
        </Field>
      </Section>

      <div className="space-y-2">
        <label className="flex cursor-pointer items-start gap-3">
          <input
            id="champ-consent"
            type="checkbox"
            name="consent"
            value={CONSENT_VALUE}
            defaultChecked={consentChecked}
            aria-describedby={errors.consent ? "consent-erreur" : undefined}
            aria-invalid={Boolean(errors.consent)}
            className="mt-1 size-5 shrink-0 accent-[var(--brand)]"
          />
          <span>{state.consentText}</span>
        </label>
        {errors.consent ? (
          <p id="consent-erreur" className="text-sm font-medium text-danger">
            {errors.consent}
          </p>
        ) : null}
        <p className="text-sm text-muted-foreground">
          Vos données servent uniquement à traiter votre demande.{" "}
          <Link href="/confidentialite" className="underline">
            Politique de confidentialité
          </Link>
        </p>
      </div>

      <button type="submit" disabled={pending} aria-disabled={pending} className={buttonClass}>
        {pending ? "Envoi en cours…" : "Envoyer ma demande"}
      </button>
    </form>
  );
}
