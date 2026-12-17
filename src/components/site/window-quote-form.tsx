"use client";

/**
 * Formulaire de devis VITRES du site, en 3 étapes courtes :
 * 1. le lieu et le nombre de vitres par type (compteurs « − / + ») ;
 * 2. les précisions qui font le prix (côtés, hauteur, dernier nettoyage, fréquence, délai,
 *    photos), toutes facultatives ;
 * 3. les coordonnées.
 *
 * Un seul formulaire HTML : les étapes masquées restent envoyées. Même action serveur et mêmes
 * protections que /demande (jeton signé, délai minimal, pot de miel, limite par adresse IP).
 * La demande arrive dans le CRM avec le détail des vitres (`leads.options.vitres`) et le nombre
 * total de vitres comme quantité ; l'agent 1 ne redemande que ce qui manque.
 */
import Link from "next/link";
import { useActionState, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from "react";
import { submitDemandeAction } from "@/app/(site)/demande/actions";
import { OriginFields } from "./origin-fields";
import { ErrorSummary, Field, FieldError, inputClass } from "@/app/(public)/form-ui";
import {
  WINDOW_COUNT_MAX,
  WINDOW_EXTRAS_BY_PLACE,
  WINDOW_EXTRA_LABELS,
  WINDOW_FREQUENCIES,
  WINDOW_FREQUENCY_LABELS,
  WINDOW_HEIGHTS,
  WINDOW_HEIGHT_LABELS,
  WINDOW_ITEMS,
  WINDOW_ITEMS_BY_PLACE,
  WINDOW_ITEM_HINTS,
  WINDOW_ITEM_LABELS,
  WINDOW_LAST_CLEANED,
  WINDOW_LAST_CLEANED_LABELS,
  WINDOW_PLACE_LABELS,
  WINDOW_PLACE_SERVICE,
  WINDOW_SIDES,
  WINDOW_SIDES_LABELS,
  WINDOW_VERANDAS,
  WINDOW_VERANDA_LABELS,
  isWindowPlace,
  type WindowFrequency,
  type WindowItem,
  type WindowPlace,
} from "@/lib/domain";
import {
  CLIENT_TYPE_OPTIONS,
  CONSENT_VALUE,
  DEMANDE_FIELDS,
  DEMANDE_FIELD_LABELS,
  FORM_TOKEN_FIELD,
  HONEYPOT_FIELD,
  NO_VALUE,
  PHOTOS_FIELD,
  PHOTO_ACCEPT,
  TIMING_OPTIONS,
  WINDOW_COUNT_FIELDS,
  WINDOW_EXTRA_FIELDS,
  YES_VALUE,
  checkPhotoSelection,
  describePhotoLimits,
  type DemandeField,
  type DemandeFormState,
} from "@/lib/forms/shared";
import { replaceInputFiles, shrinkPhoto } from "./shrink-photo";

const STEPS = ["Vos vitres", "Quelques précisions", "Vos coordonnées"] as const;

const STEP_2_FIELDS: readonly DemandeField[] = [
  "windowSides",
  "windowHeight",
  "floor",
  "hasElevator",
  "windowLastCleaned",
  "windowFrequency",
  "timing",
  "desiredDate",
  "photos",
  "message",
];

/** Étape où se trouve un champ (pour y revenir quand le serveur le refuse). */
export function stepOfField(field: DemandeField): number {
  if (field === "windowPlace") return 0;
  if ((Object.values(WINDOW_COUNT_FIELDS) as string[]).includes(field)) return 0;
  if ((Object.values(WINDOW_EXTRA_FIELDS) as string[]).includes(field) || field === "windowVeranda") return 0;
  if (STEP_2_FIELDS.includes(field)) return 1;
  return 2;
}

/** Particulier pour un logement, professionnel sinon (modifiable par la personne). */
function defaultClientType(place: WindowPlace | null): "particulier" | "pro" {
  return place === "commerce" || place === "copropriete" ? "pro" : "particulier";
}

function readCount(value: string | undefined): number {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), WINDOW_COUNT_MAX) : 0;
}

export type WindowQuoteFormProps = {
  initialState: DemandeFormState;
  /** Lieux proposés (prestations de vitres proposées, réglage `collecte.prestationsProposees`). */
  places: readonly WindowPlace[];
  defaultPlace?: WindowPlace;
  /** Rythme présélectionné (bouton d'une formule : `?frequence=…`). */
  defaultFrequency?: WindowFrequency;
  /** Préremplissage du lieu de l'intervention (page d'une commune). */
  defaultPostcode?: string;
  defaultCity?: string;
  submitLabel?: string;
};

export function WindowQuoteForm({
  initialState,
  places,
  defaultPlace,
  defaultFrequency,
  defaultPostcode,
  defaultCity,
  submitLabel = "Recevoir mon devis gratuit",
}: WindowQuoteFormProps) {
  const [state, formAction, pending] = useActionState(submitDemandeAction, initialState);
  const values = state.values;
  const errors = state.fieldErrors;

  const initialPlace = isWindowPlace(values.windowPlace) && places.includes(values.windowPlace)
    ? values.windowPlace
    : (defaultPlace ?? (places.length === 1 ? places[0] : null));
  const [step, setStep] = useState(0);
  const [stepError, setStepError] = useState<string | null>(null);
  const [place, setPlace] = useState<WindowPlace | null>(initialPlace);
  const [counts, setCounts] = useState<Record<WindowItem, number>>(
    () => Object.fromEntries(WINDOW_ITEMS.map((item) => [item, readCount(values[WINDOW_COUNT_FIELDS[item]])])) as Record<WindowItem, number>,
  );
  const [clientType, setClientType] = useState<string>(values.clientType ?? defaultClientType(initialPlace));
  const clientTypeTouched = useRef(Boolean(values.clientType));
  const [timing, setTiming] = useState<string | undefined>(values.timing);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [previews, setPreviews] = useState<Array<{ url: string | null; name: string }>>([]);

  const summaryRef = useRef<HTMLDivElement>(null);
  const headingRefs = useRef<Array<HTMLHeadingElement | null>>([]);

  const items = place ? WINDOW_ITEMS_BY_PLACE[place] : [];
  const total = items.reduce((sum, item) => sum + counts[item], 0);
  // Véranda cochée (maison) : la demande est valable sans aucune vitre comptée.
  const [veranda, setVeranda] = useState(values[WINDOW_EXTRA_FIELDS.veranda] === YES_VALUE);
  const verandaOffered = place !== null && WINDOW_EXTRAS_BY_PLACE[place].includes("veranda");
  const verandaOnly = total === 0 && veranda && verandaOffered;

  // Refus du serveur : retour à l'étape du premier champ à corriger (ajusté pendant le rendu,
  // dès que l'action renvoie un nouvel état), puis focus sur le résumé des erreurs.
  const [handledState, setHandledState] = useState(state);
  if (state !== handledState) {
    setHandledState(state);
    if (state.status === "erreur") {
      const first = DEMANDE_FIELDS.find((field) => state.fieldErrors[field]);
      setStep(first ? stepOfField(first) : STEPS.length - 1);
    }
  }
  useEffect(() => {
    if (state.status === "erreur") summaryRef.current?.focus();
  }, [state]);

  // Aperçus des photos : libérés quand la sélection change.
  useEffect(
    () => () => {
      for (const p of previews) if (p.url) URL.revokeObjectURL(p.url);
    },
    [previews],
  );

  function goTo(next: number) {
    setStep(next);
    setStepError(null);
    requestAnimationFrame(() => headingRefs.current[next]?.focus());
  }

  function next() {
    if (step === 0) {
      if (!place) return setStepError("Choisissez le type de lieu.");
      if (total === 0 && !verandaOnly) return setStepError(verandaOffered ? "Indiquez au moins une vitre, ou cochez la véranda : une estimation suffit." : "Indiquez au moins une vitre : une estimation suffit.");
    }
    goTo(Math.min(step + 1, STEPS.length - 1));
  }

  function choosePlace(value: WindowPlace) {
    setPlace(value);
    setStepError(null);
    if (!clientTypeTouched.current) setClientType(defaultClientType(value));
  }

  // Entrée dans un champ des étapes 1 et 2 : passe à l'étape suivante au lieu d'envoyer.
  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key !== "Enter" || step === STEPS.length - 1) return;
    if (e.target instanceof HTMLInputElement) {
      e.preventDefault();
      next();
    }
  }

  async function onPhotosChange(input: HTMLInputElement) {
    const selected = Array.from(input.files ?? []);
    if (selected.length === 0) {
      setPreviews([]);
      setPhotoError(null);
      return;
    }
    setPhotoBusy(true);
    const shrunk = await Promise.all(selected.map(shrinkPhoto));
    const files = replaceInputFiles(input, shrunk) ? shrunk : selected;
    const check = checkPhotoSelection(files);
    setPhotoError(check.ok ? null : check.error);
    setPreviews(
      files.map((file) => ({
        // Le HEIC ne s'affiche que dans Safari : simple vignette ailleurs.
        url: /heic|heif/i.test(file.type) ? null : URL.createObjectURL(file),
        name: file.name,
      })),
    );
    setPhotoBusy(false);
  }

  function clearPhotos(input: HTMLInputElement | null) {
    if (input) {
      input.value = "";
      replaceInputFiles(input, []);
    }
    setPreviews([]);
    setPhotoError(null);
  }

  const summary = DEMANDE_FIELDS.flatMap((name) =>
    errors[name] ? [{ name, label: DEMANDE_FIELD_LABELS[name], error: errors[name] }] : [],
  );
  const photoInputRef = useRef<HTMLInputElement>(null);

  const stepHeading = (i: number, hint?: ReactNode) => (
    <div className="space-y-1">
      <h3
        ref={(el) => {
          headingRefs.current[i] = el;
        }}
        tabIndex={-1}
        className="scroll-mt-28 font-display text-xl focus:outline-none"
      >
        {STEPS[i]}
      </h3>
      {hint ? <p className="text-sm text-[#5B6670]">{hint}</p> : null}
    </div>
  );

  return (
    <form action={formAction} noValidate onKeyDown={onKeyDown} className="space-y-5">
      <input type="hidden" name={FORM_TOKEN_FIELD} value={state.formToken} />
      <OriginFields />
      <input type="hidden" name="service" value={place ? WINDOW_PLACE_SERVICE[place] : ""} />
      <div aria-hidden="true" className="absolute -left-[10000px] h-px w-px overflow-hidden">
        <label htmlFor="champ-sujet-interne-vitres">Ne pas remplir ce champ</label>
        <input id="champ-sujet-interne-vitres" type="text" name={HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" defaultValue="" />
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium text-[#3C4956]">
          {`Étape ${step + 1} sur ${STEPS.length}`}
        </p>
        <div className="site-progress" aria-hidden="true">
          {STEPS.map((label, i) => (
            <span key={label} data-done={i <= step} />
          ))}
        </div>
      </div>

      <ErrorSummary message={state.status === "erreur" ? state.message : null} errors={summary} innerRef={summaryRef} />

      {/* Étape 1 : lieu et nombre de vitres */}
      <div hidden={step !== 0} className="space-y-5">
        {stepHeading(0, "Une estimation suffit : nous vérifions avec vous avant le devis.")}

        <fieldset id="champ-windowPlace" className="space-y-2" aria-describedby={errors.windowPlace ? "windowPlace-erreur" : undefined}>
          <legend className="font-medium">C&apos;est pour</legend>
          <div className="grid grid-cols-2 gap-2.5">
            {places.map((p) => (
              <label key={p} className="site-tile">
                <input
                  type="radio"
                  name="windowPlace"
                  value={p}
                  checked={place === p}
                  onChange={() => choosePlace(p)}
                  className="sr-only"
                />
                <PlaceIcon place={p} />
                <span>{WINDOW_PLACE_LABELS[p]}</span>
              </label>
            ))}
          </div>
          <FieldError name="windowPlace" error={errors.windowPlace} />
        </fieldset>

        {place ? (
          <fieldset className="space-y-2.5">
            <legend className="mb-2 font-medium">Combien de vitres ?</legend>
            {items.map((item) => (
              <Counter
                key={item}
                item={item}
                value={counts[item]}
                error={errors[WINDOW_COUNT_FIELDS[item]]}
                onChange={(n) => {
                  setCounts((c) => ({ ...c, [item]: n }));
                  setStepError(null);
                }}
              />
            ))}
            <p className="text-sm text-[#3C4956]" aria-live="polite">
              {total > 0 ? `${total} au total.` : verandaOnly ? "Véranda seule : c'est noté." : verandaOffered ? "Ajoutez au moins une vitre, ou cochez la véranda ci-dessous." : "Ajoutez au moins une vitre."}
            </p>
          </fieldset>
        ) : null}

        {place ? (
          <fieldset className="space-y-2">
            <legend className="font-medium">
              À prévoir aussi <span className="font-normal text-[#5B6670]">(facultatif)</span>
            </legend>
            <div className="flex flex-wrap gap-2">
              {WINDOW_EXTRAS_BY_PLACE[place].map((extra) => (
                <label key={extra} className="site-choice">
                  <input
                    type="checkbox"
                    name={WINDOW_EXTRA_FIELDS[extra]}
                    value={YES_VALUE}
                    defaultChecked={values[WINDOW_EXTRA_FIELDS[extra]] === YES_VALUE}
                    {...(extra === "veranda"
                      ? {
                          onChange: (e: ChangeEvent<HTMLInputElement>) => {
                            setVeranda(e.currentTarget.checked);
                            setStepError(null);
                          },
                        }
                      : {})}
                    className="sr-only"
                  />
                  {WINDOW_EXTRA_LABELS[extra]}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}

        {/* Le toit change le prix : demandé dès que la véranda est cochée. */}
        {veranda && verandaOffered ? (
          <Choices
            name="windowVeranda"
            legend="Votre véranda"
            options={WINDOW_VERANDAS.map((v) => ({ value: v, label: WINDOW_VERANDA_LABELS[v] }))}
            defaultValue={values.windowVeranda}
            error={errors.windowVeranda}
          />
        ) : null}
      </div>

      {/* Étape 2 : ce qui fait le prix */}
      <div hidden={step !== 1} className="space-y-5">
        {stepHeading(1, "Tout est facultatif, mais chaque réponse rend le devis plus juste.")}

        <Choices
          name="windowSides"
          legend="Côtés à nettoyer"
          options={WINDOW_SIDES.map((v) => ({ value: v, label: WINDOW_SIDES_LABELS[v] }))}
          defaultValue={values.windowSides}
          error={errors.windowSides}
        />

        {place === "appartement" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="floor" label="Étage" hint="0 pour le rez-de-chaussée." error={errors.floor} optional>
              {(ids) => (
                <input
                  id={ids.id}
                  name="floor"
                  inputMode="numeric"
                  defaultValue={values.floor ?? ""}
                  aria-describedby={ids.describedBy}
                  aria-invalid={ids.invalid}
                  className={`${inputClass} max-w-28`}
                />
              )}
            </Field>
            <Choices
              name="hasElevator"
              legend="Ascenseur"
              options={[
                { value: YES_VALUE, label: "Oui" },
                { value: NO_VALUE, label: "Non" },
              ]}
              defaultValue={values.hasElevator}
              error={errors.hasElevator}
            />
          </div>
        ) : place ? (
          <Choices
            name="windowHeight"
            legend={place === "maison" ? "Votre maison" : "Les vitres vont"}
            options={WINDOW_HEIGHTS.map((v) => ({
              value: v,
              label: place === "maison" ? WINDOW_HEIGHT_LABELS[v] : v === "plain_pied" ? "Rez-de-chaussée seulement" : WINDOW_HEIGHT_LABELS[v],
            }))}
            defaultValue={values.windowHeight}
            error={errors.windowHeight}
          />
        ) : null}

        <Choices
          name="windowLastCleaned"
          legend="Dernier nettoyage"
          options={WINDOW_LAST_CLEANED.map((v) => ({ value: v, label: WINDOW_LAST_CLEANED_LABELS[v] }))}
          defaultValue={values.windowLastCleaned}
          error={errors.windowLastCleaned}
        />

        <Choices
          name="windowFrequency"
          legend="Vous souhaitez un passage"
          options={WINDOW_FREQUENCIES.map((v) => ({ value: v, label: WINDOW_FREQUENCY_LABELS[v] }))}
          defaultValue={values.windowFrequency ?? defaultFrequency}
          error={errors.windowFrequency}
        />

        <Choices
          name="timing"
          legend="Pour quand ?"
          options={TIMING_OPTIONS}
          value={timing}
          onChange={setTiming}
          error={errors.timing}
        />
        {timing === "date" ? (
          <Field name="desiredDate" label="Date souhaitée" error={errors.desiredDate}>
            {(ids) => (
              <input
                id={ids.id}
                name="desiredDate"
                type="date"
                defaultValue={values.desiredDate ?? ""}
                aria-describedby={ids.describedBy}
                aria-invalid={ids.invalid}
                className={`${inputClass} max-w-52`}
              />
            )}
          </Field>
        ) : null}

        <Field
          name={PHOTOS_FIELD}
          label="Photos de vos vitres"
          hint={`2 ou 3 photos (une vue d'ensemble, une fenêtre de près) suffisent pour chiffrer au plus juste. ${describePhotoLimits()}`}
          error={photoError ?? errors.photos}
          optional
        >
          {(ids) => (
            <div className="space-y-3">
              {/* Champ natif masqué (libellés du navigateur en anglais selon la langue du système) :
                  le bouton visible est son libellé, le focus clavier reste sur le champ. */}
              <label className="site-choice cursor-pointer gap-2 font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[#1C2B3A]">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-5">
                  <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
                  <circle cx="12" cy="13" r="3.5" />
                </svg>
                {previews.length > 0 ? "Changer les photos" : "Ajouter des photos"}
                <input
                  ref={photoInputRef}
                  id={ids.id}
                  name={PHOTOS_FIELD}
                  type="file"
                  multiple
                  accept={PHOTO_ACCEPT}
                  onChange={(e) => void onPhotosChange(e.currentTarget)}
                  aria-describedby={ids.describedBy}
                  aria-invalid={ids.invalid}
                  className="sr-only"
                />
              </label>
              {photoBusy ? <p className="text-sm text-[#3C4956]">Préparation des photos…</p> : null}
              {!photoBusy && previews.length > 0 ? (
                <p className="text-sm text-[#3C4956]">{previews.length > 1 ? `${previews.length} photos prêtes.` : "1 photo prête."}</p>
              ) : null}
              {previews.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  {previews.map((p, i) =>
                    p.url ? (
                      // Aperçu local (blob:) : next/image ne s'applique pas.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={p.url} src={p.url} alt={`Photo ${i + 1}`} className="size-16 rounded-lg border border-[#DDD5C6] object-cover" />
                    ) : (
                      <span key={`${p.name}-${i}`} className="flex size-16 items-center justify-center rounded-lg border border-[#DDD5C6] bg-white text-xs">
                        Photo {i + 1}
                      </span>
                    ),
                  )}
                  <button type="button" onClick={() => clearPhotos(photoInputRef.current)} className="site-btn site-btn-ghost text-sm">
                    Retirer
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </Field>

        <Field name="message" label="Autres précisions" error={errors.message} optional>
          {(ids) => (
            <textarea
              id={ids.id}
              name="message"
              rows={3}
              maxLength={2000}
              placeholder="Accès, stores, vitres difficiles d'accès, horaires…"
              defaultValue={values.message ?? ""}
              aria-describedby={ids.describedBy}
              aria-invalid={ids.invalid}
              className={inputClass}
            />
          )}
        </Field>
      </div>

      {/* Étape 3 : coordonnées */}
      <div hidden={step !== 2} className="space-y-4">
        {stepHeading(2, "Pour vous envoyer le devis. Jamais de démarchage.")}

        <Choices
          name="clientType"
          legend="Vous êtes"
          options={CLIENT_TYPE_OPTIONS}
          value={clientType}
          onChange={(v) => {
            clientTypeTouched.current = true;
            setClientType(v);
          }}
          error={errors.clientType}
        />

        {clientType === "pro" ? (
          <Field name="companyName" label={place === "copropriete" ? "Syndic ou société" : DEMANDE_FIELD_LABELS.companyName} error={errors.companyName}>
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
        <p className="-mt-2 text-sm text-[#5B6670]">Un téléphone ou un email suffit. Téléphone conseillé : nous vous rappelons pour préciser votre devis.</p>

        <Field name="address" label="Adresse du lieu" hint="Numéro et rue : utile pour préparer l'intervention." error={errors.address} optional>
          {(ids) => (
            <input id={ids.id} name="address" autoComplete="street-address" defaultValue={values.address ?? ""} aria-describedby={ids.describedBy} aria-invalid={ids.invalid} className={inputClass} />
          )}
        </Field>

        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <Field name="postcode" label={DEMANDE_FIELD_LABELS.postcode} error={errors.postcode}>
            {(ids) => (
              <input
                id={ids.id}
                name="postcode"
                inputMode="numeric"
                autoComplete="postal-code"
                maxLength={5}
                defaultValue={values.postcode ?? defaultPostcode ?? ""}
                aria-describedby={ids.describedBy}
                aria-invalid={ids.invalid}
                className={inputClass}
              />
            )}
          </Field>
          <Field name="city" label={DEMANDE_FIELD_LABELS.city} error={errors.city} optional>
            {(ids) => (
              <input id={ids.id} name="city" autoComplete="address-level2" defaultValue={values.city ?? defaultCity ?? ""} aria-describedby={ids.describedBy} aria-invalid={ids.invalid} className={inputClass} />
            )}
          </Field>
        </div>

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
          <FieldError name="consent" error={errors.consent} />
        </div>
      </div>

      {stepError ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {stepError}
        </p>
      ) : null}

      <div className="flex items-center gap-3">
        {step > 0 ? (
          <button type="button" onClick={() => goTo(step - 1)} className="site-btn site-btn-ghost">
            Retour
          </button>
        ) : null}
        {/* Clés distinctes : sans elles, React réutiliserait le même bouton, qui deviendrait
            « submit » pendant le clic sur « Continuer » et enverrait le formulaire trop tôt. */}
        {step < STEPS.length - 1 ? (
          <button key="continuer" type="button" onClick={next} className="site-btn site-btn-primary flex-1">
            Continuer
          </button>
        ) : (
          <button key="envoyer" type="submit" disabled={pending || photoBusy} aria-disabled={pending || photoBusy} className="site-btn site-btn-primary flex-1">
            {pending ? "Envoi en cours…" : submitLabel}
          </button>
        )}
      </div>

      <p className="text-xs leading-relaxed text-[#5B6670]">
        Devis gratuit et sans engagement. Vos données servent uniquement à traiter votre demande :{" "}
        <Link href="/confidentialite" className="underline underline-offset-2">
          politique de confidentialité
        </Link>
        .
      </p>
    </form>
  );
}

function Counter({ item, value, error, onChange }: { item: WindowItem; value: number; error?: string; onChange: (n: number) => void }) {
  const name = WINDOW_COUNT_FIELDS[item];
  const label = WINDOW_ITEM_LABELS[item];
  const set = (n: number) => onChange(Math.min(Math.max(Number.isFinite(n) ? Math.trunc(n) : 0, 0), WINDOW_COUNT_MAX));
  return (
    <div className="space-y-1">
      <div className="site-stepper">
        <label htmlFor={`champ-${name}`} className="min-w-0">
          <span className="block font-medium">{label}</span>
          <span id={`${name}-aide`} className="block text-xs text-[#5B6670]">
            {WINDOW_ITEM_HINTS[item]}
          </span>
        </label>
        <div className="flex items-center gap-1">
          <button type="button" aria-label={`${label} : une de moins`} disabled={value <= 0} onClick={() => set(value - 1)}>
            −
          </button>
          <input
            id={`champ-${name}`}
            name={name}
            type="number"
            inputMode="numeric"
            min={0}
            max={WINDOW_COUNT_MAX}
            value={value}
            onChange={(e) => set(Number(e.target.value))}
            onFocus={(e) => e.currentTarget.select()}
            aria-describedby={`${name}-aide${error ? ` ${name}-erreur` : ""}`}
            aria-invalid={Boolean(error)}
          />
          <button type="button" aria-label={`${label} : une de plus`} disabled={value >= WINDOW_COUNT_MAX} onClick={() => set(value + 1)}>
            +
          </button>
        </div>
      </div>
      <FieldError name={name} error={error} />
    </div>
  );
}

/** Choix exclusif en pastilles : contrôlé (`value` + `onChange`) ou libre (`defaultValue`). */
function Choices({
  name,
  legend,
  options,
  value,
  defaultValue,
  onChange,
  error,
}: {
  name: string;
  legend: ReactNode;
  options: ReadonlyArray<{ value: string; label: string }>;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  error?: string;
}) {
  return (
    <fieldset id={`champ-${name}`} className="space-y-2" aria-describedby={error ? `${name}-erreur` : undefined}>
      <legend className="font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label key={o.value} className="site-choice">
            <input
              type="radio"
              name={name}
              value={o.value}
              className="sr-only"
              {...(onChange ? { checked: value === o.value, onChange: () => onChange(o.value) } : { defaultChecked: defaultValue === o.value })}
            />
            {o.label}
          </label>
        ))}
      </div>
      <FieldError name={name} error={error} />
    </fieldset>
  );
}

function PlaceIcon({ place }: { place: WindowPlace }) {
  const common = {
    viewBox: "0 0 32 32",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    className: "size-7 text-[#1C2B3A]",
  };
  switch (place) {
    case "maison":
      return (
        <svg {...common}>
          <path d="M4 15 16 5l12 10" />
          <path d="M7 13v14h18V13" />
          <rect x="11" y="17" width="4" height="4" />
          <rect x="18" y="17" width="4" height="10" />
        </svg>
      );
    case "appartement":
      return (
        <svg {...common}>
          <rect x="7" y="4" width="18" height="24" rx="1" />
          <path d="M11 9h2M15 9h2M19 9h2M11 14h2M15 14h2M19 14h2M11 19h2M19 19h2" />
          <path d="M14 28v-5h4v5" />
        </svg>
      );
    case "commerce":
      return (
        <svg {...common}>
          <path d="M4 12h24l-2-6H6z" />
          <path d="M6 12v15h20V12" />
          <rect x="9" y="16" width="9" height="7" />
          <path d="M21 27v-11h2v11" />
        </svg>
      );
    case "copropriete":
      return (
        <svg {...common}>
          <rect x="4" y="9" width="11" height="19" rx="1" />
          <rect x="17" y="4" width="11" height="24" rx="1" />
          <path d="M8 13h3M8 18h3M21 9h3M21 14h3M21 19h3" />
          <path d="M8 28v-4h3v4M21 28v-4h3v4" />
        </svg>
      );
  }
}
