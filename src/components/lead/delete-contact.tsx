"use client";

import { useId, useState } from "react";
import { ActionForm, type FormAction } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { IconTrash } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";

/** Ce que la suppression effacera (même forme que `ContactDataSummary` de `@/lib/rgpd`). */
type Summary = { leads: number; messages: number; quotes: number; jobs: number; photos: number };

function plural(n: number, one: string, many: string): string {
  return `${n} ${n > 1 ? many : one}`;
}

/**
 * Bouton « Supprimer le contact » : fenêtre qui liste ce qui sera effacé et exige de taper
 * « SUPPRIMER ». Le serveur revérifie le droit et le mot (l'interface n'est jamais la barrière).
 */
export function DeleteContactButton({ action, leadId, summary }: { action: FormAction; leadId: string; summary: Summary }) {
  const [open, setOpen] = useState(false);
  const inputId = useId();
  const hintId = useId();

  return (
    <>
      <Button variant="danger" block onClick={() => setOpen(true)}>
        <IconTrash />
        Supprimer le contact…
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} size="sm" title="Supprimer toutes les données de ce contact ?">
        <div className="modal-body flex flex-col gap-4 text-sm">
          <div>
            <p className="mb-2">Seront effacés définitivement, pour cette personne :</p>
            <ul className="list-disc pl-5">
              <li>sa fiche contact (coordonnées, consentement) ;</li>
              <li>
                {summary.leads > 1
                  ? `${summary.leads} demandes, avec leur historique, leurs notes et les journaux de l'IA ;`
                  : `${plural(summary.leads, "demande", "demandes")}, avec son historique, ses notes et les journaux de l'IA ;`}
              </li>
              {summary.messages > 0 ? <li>{`${plural(summary.messages, "message", "messages")} et les validations liées ;`}</li> : null}
              {summary.quotes > 0 ? <li>{`${plural(summary.quotes, "devis", "devis")} ;`}</li> : null}
              {summary.jobs > 0 ? <li>{`${plural(summary.jobs, "intervention", "interventions")} ;`}</li> : null}
              {summary.photos > 0 ? <li>{`${plural(summary.photos, "photo", "photos")} dans le stockage ;`}</li> : null}
            </ul>
            <p className="mt-2 text-muted-foreground">
              Irréversible. Pensez à exporter les données d&apos;abord si la personne les a demandées. Si elle s&apos;est opposée
              aux messages, son opposition reste enregistrée (sous forme d&apos;empreinte illisible).
            </p>
          </div>
          <ActionForm action={action} submitLabel="Supprimer définitivement" pendingLabel="Suppression…" submitVariant="danger">
            <input type="hidden" name="leadId" value={leadId} />
            <div>
              <label htmlFor={inputId} className="label">
                Tapez SUPPRIMER pour confirmer
              </label>
              <input
                id={inputId}
                name="confirm"
                className="control"
                required
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                aria-describedby={hintId}
              />
              <p id={hintId} className="mt-1 text-xs text-muted-foreground">
                En majuscules.
              </p>
            </div>
          </ActionForm>
        </div>
      </Modal>
    </>
  );
}
