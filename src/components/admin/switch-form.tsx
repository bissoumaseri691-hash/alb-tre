"use client";

import { useId, useOptimistic, useState, useTransition, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ActionFeedback, type ActionFeedbackState } from "@/components/ui/feedback";
import { Modal } from "@/components/ui/modal";
import type { FormAction } from "@/components/ui/action-form";

/**
 * Interrupteur relié à une action serveur : la position change tout de suite, puis revient si
 * le serveur refuse. Envoie les champs `fields` + `value` (« on » / « off »).
 *
 * `confirmOff` : fenêtre de confirmation avant de COUPER (ex. mode simulation global) ; la
 * confirmation ajoute `confirm=oui`, que le serveur exige.
 */
export function SwitchForm({
  action,
  fields,
  checked,
  label,
  hint,
  disabled,
  confirmOff,
}: {
  action: FormAction;
  fields: Record<string, string>;
  checked: boolean;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
  confirmOff?: { title: string; body: ReactNode; confirmLabel: string };
}) {
  const [optimistic, setOptimistic] = useOptimistic(checked);
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<ActionFeedbackState>(null);
  const [confirming, setConfirming] = useState(false);
  const id = useId();
  const hintId = `${id}-aide`;

  function send(next: boolean, confirm = false) {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    data.set("value", next ? "on" : "off");
    if (confirm) data.set("confirm", "oui");
    setFeedback(null);
    startTransition(async () => {
      setOptimistic(next);
      const result = await action(null, data);
      // Un succès s'affiche par la nouvelle position ; seul un refus mérite un message.
      setFeedback(result.ok ? null : result);
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start justify-between gap-4">
        <label htmlFor={id} className="min-w-0 text-sm">
          <span className="font-medium">{label}</span>
          {hint ? (
            <span id={hintId} className="block text-xs text-muted-foreground">
              {hint}
            </span>
          ) : null}
        </label>
        <input
          id={id}
          type="checkbox"
          role="switch"
          className="switch mt-0.5"
          checked={optimistic}
          disabled={disabled || pending}
          aria-describedby={hint ? hintId : undefined}
          onChange={(event) => {
            const next = event.currentTarget.checked;
            if (!next && confirmOff) setConfirming(true);
            else send(next);
          }}
        />
      </div>
      <ActionFeedback state={feedback} />

      {confirmOff ? (
        <Modal open={confirming} onClose={() => setConfirming(false)} size="sm" title={confirmOff.title}>
          <div className="modal-body text-sm">{confirmOff.body}</div>
          <div className="modal-footer">
            <Button onClick={() => setConfirming(false)}>Annuler</Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirming(false);
                send(false, true);
              }}
            >
              {confirmOff.confirmLabel}
            </Button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
