"use client";

import { startTransition, useActionState, useId, useState, type FormEvent } from "react";
import { ActionFeedback } from "@/components/ui/feedback";
import { Button } from "@/components/ui/button";
import { IconCheck, IconEdit, IconX } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { SubmitButton } from "@/components/ui/submit-button";
import type { FormAction } from "@/components/ui/action-form";

type Mode = "modifier" | "refuser" | null;

/**
 * Boutons Valider / Modifier / Refuser d'un élément de la file « À valider ».
 * Modifier : le texte est corrigé dans une fenêtre (la mention « Assistant automatique » et le
 * pied de message sont remis par l'envoi). Refuser : un commentaire est obligatoire.
 */
export function ApprovalActions({
  approvalId,
  action,
  message,
}: {
  approvalId: string;
  action: FormAction;
  message: { subject: string | null; content: string; channel: string } | null;
}) {
  const [state, formAction] = useActionState(action, null);
  const [mode, setMode] = useState<Mode>(null);
  const ids = { subject: useId(), content: useId(), comment: useId() };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setMode(null);
    startTransition(() => formAction(data));
  }

  const decided = state?.ok === true;

  return (
    <div className="flex flex-col gap-2">
      {!decided ? (
        <div className="flex flex-wrap gap-2">
          <form onSubmit={submit}>
            <input type="hidden" name="approvalId" value={approvalId} />
            <input type="hidden" name="decision" value="valide" />
            <SubmitButton>
              <IconCheck />
              Valider
            </SubmitButton>
          </form>
          {message ? (
            <Button onClick={() => setMode("modifier")}>
              <IconEdit />
              Modifier
            </Button>
          ) : null}
          <Button variant="ghost" onClick={() => setMode("refuser")}>
            <IconX />
            Refuser
          </Button>
        </div>
      ) : null}
      <ActionFeedback state={state} />

      <Modal open={mode === "modifier"} onClose={() => setMode(null)} size="lg" title="Modifier puis valider">
        <form className="modal-form" onSubmit={submit}>
          <input type="hidden" name="approvalId" value={approvalId} />
          <input type="hidden" name="decision" value="modifie" />
          <div className="modal-body flex flex-col gap-4">
            {message?.channel === "email" ? (
              <div>
                <label htmlFor={ids.subject} className="label">
                  Objet
                </label>
                <input id={ids.subject} name="editedSubject" className="control" defaultValue={message.subject ?? ""} maxLength={200} />
              </div>
            ) : null}
            <div>
              <label htmlFor={ids.content} className="label">
                Texte du message
              </label>
              <textarea id={ids.content} name="editedContent" className="control" rows={10} required defaultValue={message?.content ?? ""} />
              <p className="field-hint">La mention « Assistant automatique de … » et le lien de désinscription sont remis automatiquement.</p>
            </div>
          </div>
          <div className="modal-footer">
            <Button onClick={() => setMode(null)}>Annuler</Button>
            <Button type="submit" variant="primary">
              Valider le texte modifié
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={mode === "refuser"} onClose={() => setMode(null)} size="sm" title="Refuser">
        <form className="modal-form" onSubmit={submit}>
          <input type="hidden" name="approvalId" value={approvalId} />
          <input type="hidden" name="decision" value="refuse" />
          <div className="modal-body">
            <label htmlFor={ids.comment} className="label">
              Pourquoi ? <span className="field-required" aria-hidden="true">*</span>
            </label>
            <textarea id={ids.comment} name="comment" className="control" rows={3} required maxLength={2000} />
            <p className="field-hint">Rien ne sera envoyé au client.</p>
          </div>
          <div className="modal-footer">
            <Button onClick={() => setMode(null)}>Annuler</Button>
            <Button type="submit" variant="danger">
              Refuser
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
