"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import {
  COMPLEMENT_FIELDS,
  COMPLEMENT_FIELD_LABELS,
  COMPLEMENT_TOKEN_FIELD,
  DATE_FLEX_OPTIONS,
  SERVICE_OPTIONS,
  SOILING_OPTIONS,
  YES_NO_OPTIONS,
  planComplementFields,
  type ComplementFormState,
  type ComplementView,
} from "@/lib/forms/shared";
import { ErrorSummary, Field, RadioGroup, Section, buttonClass, inputClass } from "../../form-ui";
import { submitComplementAction } from "./actions";

type Contact = { name: string; phone: string; email: string };

/** Coordonnées de la société (réglages), pour une personne dont le lien ne fonctionne plus. */
export function ContactCompany({ name, phone, email }: Contact) {
  if (!phone && !email) return <p>Vous pouvez répondre directement au message reçu de {name}.</p>;
  return (
    <ul className="list-disc space-y-1 pl-5">
      {phone ? (
        <li>
          Par téléphone :{" "}
          <a className="font-medium text-brand underline" href={`tel:${phone.replace(/[^\d+]/g, "")}`}>
            {phone}
          </a>
        </li>
      ) : null}
      {email ? (
        <li>
          Par email :{" "}
          <a className="font-medium text-brand underline" href={`mailto:${email}`}>
            {email}
          </a>
        </li>
      ) : null}
    </ul>
  );
}

export function ComplementForm(p: {
  token: string;
  view: ComplementView;
  initialState: ComplementFormState;
  /** Plus petite date acceptée par le serveur (AAAA-MM-JJ). */
  minDate: string;
  contact: Contact;
}) {
  const { view } = p;
  const [state, formAction, pending] = useActionState(submitComplementAction, p.initialState);
  const [service, setService] = useState(p.initialState.values.service ?? "");
  const summaryRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state.status === "erreur") summaryRef.current?.focus();
  }, [state]);

  if (state.status === "envoye") {
    return (
      <div role="status" className="space-y-2 rounded-card border border-success bg-success-soft px-4 py-4 text-success-strong">
        <p className="text-lg font-semibold">Merci, c&apos;est noté !</p>
        <p>Vos précisions sont enregistrées. Nous revenons vers vous pour la suite de votre demande.</p>
      </div>
    );
  }
  if (state.status === "deja_complete") {
    return (
      <div role="status" className="rounded-card border border-border bg-card px-4 py-4">
        <p className="font-semibold">Votre demande est déjà complète : il n&apos;y a plus rien à remplir. Merci !</p>
      </div>
    );
  }
  if (state.status === "lien_invalide") {
    return (
      <div role="alert" className="space-y-2 rounded-card border border-warning bg-warning-soft px-4 py-4 text-warning-strong">
        <p className="font-semibold">Ce lien n&apos;est plus valable. Votre demande est conservée : contactez-nous.</p>
        <ContactCompany {...p.contact} />
      </div>
    );
  }

  const errors = state.fieldErrors;
  const values = state.values;
  const shown = planComplementFields(view, service).shown;
  const summary = COMPLEMENT_FIELDS.flatMap((name) =>
    errors[name] ? [{ name, label: COMPLEMENT_FIELD_LABELS[name], error: errors[name] }] : [],
  );

  return (
    <form action={formAction} noValidate className="space-y-6">
      <input type="hidden" name={COMPLEMENT_TOKEN_FIELD} value={p.token} />
      <ErrorSummary message={state.status === "erreur" ? state.message : null} errors={summary} innerRef={summaryRef} />

      {shown.includes("service") ? (
        <Section title="La prestation">
          <Field name="service" label={COMPLEMENT_FIELD_LABELS.service} error={errors.service}>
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
                {SERVICE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </Section>
      ) : null}

      {shown.includes("localisation") ? (
        <Section title="Le lieu à nettoyer">
          <Field name="address" label={COMPLEMENT_FIELD_LABELS.address} error={errors.address} optional>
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
            <Field name="postcode" label={COMPLEMENT_FIELD_LABELS.postcode} error={errors.postcode}>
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
            <Field name="city" label={COMPLEMENT_FIELD_LABELS.city} error={errors.city} optional>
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
        </Section>
      ) : null}

      {shown.some((f) => f === "surface_m2" || f === "quantite" || f === "niveau_salissure") ? (
        <Section title="Le nettoyage">
          {shown.includes("surface_m2") ? (
            <Field name="surfaceM2" label={COMPLEMENT_FIELD_LABELS.surfaceM2} error={errors.surfaceM2}>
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
          {shown.includes("quantite") ? (
            <Field
              name="quantity"
              label={COMPLEMENT_FIELD_LABELS.quantity}
              hint="Nombre de places de canapé, de matelas ou de tapis."
              error={errors.quantity}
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
          {shown.includes("niveau_salissure") ? (
            <RadioGroup
              name="soilingLevel"
              legend={COMPLEMENT_FIELD_LABELS.soilingLevel}
              options={SOILING_OPTIONS}
              value={values.soilingLevel}
              error={errors.soilingLevel}
            />
          ) : null}
        </Section>
      ) : null}

      {shown.includes("date_souhaitee") ? (
        <Section title="La date">
          {view.desiredDateText ? (
            <p className="text-sm text-muted-foreground">Vous nous aviez indiqué : « {view.desiredDateText} ».</p>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="desiredDate" label={COMPLEMENT_FIELD_LABELS.desiredDate} error={errors.desiredDate}>
              {(ids) => (
                <input
                  id={ids.id}
                  name="desiredDate"
                  type="date"
                  min={p.minDate}
                  defaultValue={values.desiredDate}
                  aria-describedby={ids.describedBy}
                  aria-invalid={ids.invalid}
                  className={inputClass}
                />
              )}
            </Field>
            <Field
              name="desiredDateFlex"
              label={COMPLEMENT_FIELD_LABELS.desiredDateFlex}
              hint="Si vous n'avez pas de date précise."
              error={errors.desiredDateFlex}
            >
              {(ids) => (
                <select
                  id={ids.id}
                  name="desiredDateFlex"
                  defaultValue={values.desiredDateFlex ?? ""}
                  aria-describedby={ids.describedBy}
                  aria-invalid={ids.invalid}
                  className={inputClass}
                >
                  <option value="">—</option>
                  {DATE_FLEX_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
        </Section>
      ) : null}

      {shown.includes("etage_ascenseur") ? (
        <Section title="L'accès">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="floor" label={COMPLEMENT_FIELD_LABELS.floor} hint="0 pour le rez-de-chaussée." error={errors.floor}>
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
            <Field
              name="hasElevator"
              label={COMPLEMENT_FIELD_LABELS.hasElevator}
              hint="À indiquer si le lieu est en étage."
              error={errors.hasElevator}
            >
              {(ids) => (
                <select
                  id={ids.id}
                  name="hasElevator"
                  defaultValue={values.hasElevator ?? ""}
                  aria-describedby={ids.describedBy}
                  aria-invalid={ids.invalid}
                  className={inputClass}
                >
                  <option value="">—</option>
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
      ) : null}

      <button type="submit" disabled={pending} aria-disabled={pending} className={buttonClass}>
        {pending ? "Envoi en cours…" : "Envoyer mes précisions"}
      </button>
    </form>
  );
}
