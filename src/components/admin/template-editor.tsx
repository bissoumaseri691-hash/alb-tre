"use client";

import { useId, useMemo, useState } from "react";
import { ActionForm, type FormAction } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { ensureAiDisclosure } from "@/lib/messaging/disclosure";
import { smsSize } from "@/lib/messaging/gsm";
import { renderTemplate } from "@/lib/messaging/render";

type EditableTemplate = {
  id: string;
  channel: string;
  subject: string | null;
  body: string;
  variables: string[];
  approved: boolean;
  seen: string;
};

function preview(text: string, values: Record<string, string>, allowed: string[]): { text: string } | { error: string } {
  try {
    return { text: renderTemplate(text, values, allowed) };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Modèle illisible." };
  }
}

/**
 * Modification d'un modèle avec aperçu en direct (valeurs d'exemple) et, pour un SMS, le nombre
 * de caractères et de SMS facturés. Le bouton d'approbation n'agit que sur le texte ENREGISTRÉ :
 * il est désactivé tant qu'une modification n'est pas enregistrée.
 */
export function TemplateEditor({
  template,
  saveAction,
  decideAction,
  previewValues,
  companyName,
  canApprove,
}: {
  template: EditableTemplate;
  saveAction: FormAction;
  decideAction: FormAction;
  previewValues: Record<string, string>;
  companyName: string;
  canApprove: boolean;
}) {
  const [subject, setSubject] = useState(template.subject ?? "");
  const [body, setBody] = useState(template.body);
  const ids = { subject: useId(), body: useId(), vars: useId() };
  const isEmail = template.channel === "email";
  const isSms = template.channel === "sms";
  const dirty = body.replace(/\r\n?/g, "\n").trim() !== template.body || (isEmail && subject.trim() !== (template.subject ?? ""));

  const rendered = useMemo(() => {
    const b = preview(body, previewValues, template.variables);
    const s = isEmail ? preview(subject, previewValues, template.variables) : null;
    return {
      body: "text" in b ? { text: ensureAiDisclosure(b.text, companyName) } : b,
      subject: s,
    };
  }, [body, subject, previewValues, template.variables, isEmail, companyName]);
  const size = isSms && "text" in rendered.body ? smsSize(rendered.body.text) : null;

  return (
    <div className="flex flex-col gap-4">
      <ActionForm action={saveAction} submitLabel="Enregistrer le texte" submitVariant="secondary">
        <input type="hidden" name="id" value={template.id} />
        {isEmail ? (
          <div>
            <label htmlFor={ids.subject} className="label">
              Objet
            </label>
            <input
              id={ids.subject}
              name="subject"
              className="control"
              value={subject}
              maxLength={200}
              onChange={(e) => setSubject(e.target.value)}
            />
          </div>
        ) : null}
        <div>
          <label htmlFor={ids.body} className="label">
            Texte
          </label>
          <textarea
            id={ids.body}
            name="body"
            className="control font-mono text-sm"
            rows={isSms ? 4 : 10}
            value={body}
            maxLength={isSms ? 1000 : 5000}
            aria-describedby={ids.vars}
            onChange={(e) => setBody(e.target.value)}
          />
          <p id={ids.vars} className="field-hint">
            Variables possibles : {template.variables.map((v) => `{{${v}}}`).join(", ")}. La mention « Assistant automatique de{" "}
            {companyName} » est ajoutée au début si elle manque.
          </p>
        </div>
      </ActionForm>

      <div className="rounded-card border border-dashed border-input bg-muted/50 p-3">
        <p className="mb-2 flex flex-wrap items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Aperçu avec des valeurs d&apos;exemple
          {size ? (
            <Badge tone={size.segments > 2 ? "warning" : "neutral"}>
              {`${size.units} caractères · ${size.segments} SMS${size.encoding === "unicode" ? " (accents : 70 caractères par SMS)" : ""}`}
            </Badge>
          ) : null}
        </p>
        {rendered.subject ? (
          "text" in rendered.subject ? (
            <p className="mb-2 text-sm font-semibold">{rendered.subject.text}</p>
          ) : (
            <Alert tone="danger" className="mb-2">{`Objet : ${rendered.subject.error}`}</Alert>
          )
        ) : null}
        {"text" in rendered.body ? (
          <p className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{rendered.body.text}</p>
        ) : (
          <Alert tone="danger">{rendered.body.error}</Alert>
        )}
        {isEmail ? (
          <p className="mt-2 text-xs text-muted-foreground">Le pied de page (coordonnées et lien de désinscription) est ajouté à l&apos;envoi.</p>
        ) : null}
      </div>

      {canApprove && !template.approved && dirty ? (
        <p className="text-sm text-muted-foreground">
          Enregistrez d&apos;abord le texte modifié : l&apos;approbation porte sur le texte enregistré.
        </p>
      ) : canApprove ? (
        <ActionForm
          action={decideAction}
          submitLabel={template.approved ? "Retirer l'approbation" : "Approuver ce texte"}
          submitVariant={template.approved ? "ghost" : "primary"}
        >
          <input type="hidden" name="id" value={template.id} />
          <input type="hidden" name="seen" value={template.seen} />
          <input type="hidden" name="decision" value={template.approved ? "retirer" : "approuver"} />
        </ActionForm>
      ) : null}
    </div>
  );
}
