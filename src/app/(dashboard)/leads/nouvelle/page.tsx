import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import type { ReactNode } from "react";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { ActionForm } from "@/components/ui/action-form";
import { Alert } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Card, PageHeader } from "@/components/ui/page";
import { can } from "@/lib/auth";
import { requirePermission } from "@/lib/dashboard/context";
import { LEAD_STATUS_LABELS } from "@/lib/domain";
import { MANUAL_SOURCE_OPTIONS } from "@/lib/dashboard/new-lead";
import {
  CLIENT_TYPE_OPTIONS,
  SERVICE_OPTIONS,
  SOILING_OPTIONS,
  YES_NO_OPTIONS,
  earliestDesiredDate,
  loadSiteConsentText,
} from "@/lib/forms";
import { createLeadAction } from "./actions";

export const metadata: Metadata = { title: "Nouvelle demande" };

/**
 * Saisie manuelle d'une demande (client qui appelle, partenaire, copropriété…). Chaque affichage
 * porte un identifiant de formulaire : un double envoi ne crée pas deux demandes.
 */
export default async function NewLeadPage() {
  const user = await requirePermission("leads:create");
  const db = getDb();
  const canAssign = can(user, "leads:assign");
  const [consentText, team] = await Promise.all([
    loadSiteConsentText(db),
    canAssign
      ? db.select({ id: users.id, fullName: users.fullName, email: users.email }).from(users).where(eq(users.active, true))
      : Promise.resolve([]),
  ]);
  const people = team
    .map((p) => ({ id: p.id, name: p.fullName?.trim() || p.email }))
    .sort((a, b) => (a.id === user.id ? -1 : b.id === user.id ? 1 : a.name.localeCompare(b.name, "fr")));
  const now = new Date();

  return (
    <div className="page-container">
      <PageHeader
        back={{ href: "/pipeline", label: "Pipeline" }}
        title="Nouvelle demande"
        description="Pour une demande reçue par téléphone, par email, d'un partenaire ou d'une copropriété."
      />
      <Alert tone="info" className="mb-4">
        L&apos;assistant automatique ne traite pas les demandes saisies ici et n&apos;envoie aucun message : vous suivez la demande
        vous-même. L&apos;adresse est localisée pour la zone et la distance.
      </Alert>
      <ActionForm action={createLeadAction} submitLabel="Enregistrer la demande" pendingLabel="Enregistrement…">
        <input type="hidden" name="submissionId" value={randomUUID()} />

        <Card title="Origine">
          <RadioGroup
            name="source"
            legend="D'où vient la demande ?"
            options={MANUAL_SOURCE_OPTIONS}
            defaultValue="direct"
            hint="On ne peut appeler un particulier que s'il a lui-même fait la demande (« Contact direct ») : la règle contre le démarchage s'applique. Un professionnel peut toujours être appelé."
          />
          <Input
            name="sourceDetail"
            label="Précision"
            optional
            className="mt-4"
            hint="Nom du partenaire, du syndic, de la personne qui vous a recommandé…"
          />
        </Card>

        <Card title="Contact">
          <div className="grid gap-4 sm:grid-cols-2">
            <Select name="clientType" label="Type de client" options={CLIENT_TYPE_OPTIONS} defaultValue="particulier" required />
            <Input name="companyName" label="Société" optional hint="Obligatoire pour un professionnel." autoComplete="organization" />
            <Input name="firstName" label="Prénom" optional autoComplete="given-name" />
            <Input name="lastName" label="Nom" optional autoComplete="family-name" />
            <Input name="phone" label="Téléphone" type="tel" inputMode="tel" optional autoComplete="tel" />
            <Input name="email" label="Email" type="email" inputMode="email" optional autoComplete="email" />
          </div>
          <p className="field-hint">Au moins un prénom, un nom ou une société ; au moins un téléphone ou un email.</p>
          <label className="mt-4 flex items-start gap-3">
            <input type="checkbox" name="consent" className="checkbox mt-0.5" aria-describedby="nouvelle-consent-aide" />
            <span className="min-w-0">
              <span className="label">La personne accepte d&apos;être recontactée par SMS ou email</span>
              <span id="nouvelle-consent-aide" className="field-hint mt-0 block">
                {`Texte enregistré comme preuve : « ${consentText} ». Cochez seulement si elle l'a dit (au téléphone ou par écrit). Sans accord, aucun SMS ni email automatique ne lui sera envoyé.`}
              </span>
            </span>
          </label>
        </Card>

        <Card title="Lieu d'intervention">
          <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <Input name="address" label="Adresse" optional autoComplete="street-address" />
            <Input name="postcode" label="Code postal" inputMode="numeric" required autoComplete="postal-code" />
            <Input name="city" label="Ville" optional autoComplete="address-level2" />
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Input name="floor" label="Étage" inputMode="numeric" optional hint="0 pour le rez-de-chaussée." />
            <Select name="hasElevator" label="Ascenseur" options={YES_NO_OPTIONS} placeholder="Non précisé" />
          </div>
        </Card>

        <Card title="Demande">
          <div className="grid gap-4 sm:grid-cols-2">
            <Select name="service" label="Prestation" options={SERVICE_OPTIONS} placeholder="Choisir…" required className="sm:col-span-2" />
            <Input name="surfaceM2" label="Surface (m²)" inputMode="decimal" optional hint="Selon la prestation." />
            <Input name="quantity" label="Quantité" inputMode="numeric" optional hint="Canapés, matelas, tapis… selon la prestation." />
            <Select name="soilingLevel" label="Niveau de salissure" options={SOILING_OPTIONS} placeholder="Non précisé" />
            <Input name="desiredDate" label="Date souhaitée" type="date" optional min={earliestDesiredDate(now)} />
            <Input name="desiredDateText" label="Disponibilités" optional hint="Ex. « en semaine après 17 h », « dès que possible »." className="sm:col-span-2" />
          </div>
          <Field id="nouvelle-notes" label="Notes" optional hint="Ce que la personne a dit : enregistré comme note d'appel sur la fiche." className="mt-4">
            <textarea id="nouvelle-notes" name="notes" rows={4} className="control" aria-describedby="nouvelle-notes-aide" />
          </Field>
        </Card>

        <Card title="Suivi">
          <RadioGroup
            name="initialStatus"
            legend="Statut de départ"
            defaultValue="nouveau"
            options={[
              { value: "nouveau", label: LEAD_STATUS_LABELS.nouveau, description: "Reste à traiter (informations à compléter, rappel à faire)." },
              { value: "qualifie", label: LEAD_STATUS_LABELS.qualifie, description: "Toutes les informations utiles au devis sont là." },
            ]}
          />
          {canAssign ? (
            <Select
              name="assignedTo"
              label="Assignée à"
              options={people.map((p) => ({ value: p.id, label: p.id === user.id ? `${p.name} (vous)` : p.name }))}
              defaultValue={user.id}
              className="mt-4"
            />
          ) : (
            <p className="field-hint mt-4">La demande vous sera assignée.</p>
          )}
        </Card>
      </ActionForm>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Champs
// ---------------------------------------------------------------------------

function Input({
  name,
  label,
  hint,
  type = "text",
  required,
  optional,
  inputMode,
  autoComplete = "off",
  min,
  className,
}: {
  name: string;
  label: string;
  hint?: ReactNode;
  type?: string;
  required?: boolean;
  optional?: boolean;
  inputMode?: "decimal" | "numeric" | "tel" | "email";
  autoComplete?: string;
  min?: string;
  className?: string;
}) {
  const id = `nouvelle-${name}`;
  return (
    <Field id={id} label={label} hint={hint} required={required} optional={optional} className={className}>
      <input
        id={id}
        name={name}
        type={type}
        inputMode={inputMode}
        autoComplete={autoComplete}
        required={required}
        min={min}
        className="control"
        aria-describedby={hint ? `${id}-aide` : undefined}
      />
    </Field>
  );
}

function Select({
  name,
  label,
  options,
  defaultValue = "",
  placeholder,
  required,
  className,
}: {
  name: string;
  label: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  defaultValue?: string;
  placeholder?: string;
  required?: boolean;
  className?: string;
}) {
  const id = `nouvelle-${name}`;
  return (
    <Field id={id} label={label} required={required} className={className}>
      <select id={id} name={name} className="control" defaultValue={defaultValue} required={required}>
        {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

function RadioGroup({
  name,
  legend,
  options,
  defaultValue,
  hint,
}: {
  name: string;
  legend: string;
  options: ReadonlyArray<{ value: string; label: string; description: string }>;
  defaultValue: string;
  hint?: string;
}) {
  return (
    <fieldset className="flex flex-col gap-3" aria-describedby={hint ? `nouvelle-${name}-aide` : undefined}>
      <legend className="label">{legend}</legend>
      {options.map((o) => (
        <label key={o.value} className="flex cursor-pointer items-start gap-3">
          <input type="radio" name={name} value={o.value} defaultChecked={o.value === defaultValue} className="checkbox mt-0.5" />
          <span className="min-w-0 text-sm">
            <span className="font-medium">{o.label}</span>
            <span className="block text-muted-foreground">{o.description}</span>
          </span>
        </label>
      ))}
      {hint ? (
        <p id={`nouvelle-${name}-aide`} className="field-hint mt-0">
          {hint}
        </p>
      ) : null}
    </fieldset>
  );
}
