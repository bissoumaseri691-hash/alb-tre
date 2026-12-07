/**
 * Champs d'un rendez-vous (agenda, fiche d'une demande) : type, titre, jour et heures, personne
 * qui l'assure, lieu, note, et la case pour enregistrer malgré un chevauchement.
 */
import { APPOINTMENT_KIND_LABELS } from "@/lib/agenda";
import { APPOINTMENT_KINDS, type AppointmentKind } from "@/lib/domain";

export type AppointmentDefaults = {
  kind: AppointmentKind;
  title: string;
  date: string;
  start: string;
  end: string;
  assigneeId: string;
  place: string;
  notes: string;
};

export function AppointmentFields({
  idPrefix,
  team,
  defaults,
  leadId,
  id,
}: {
  idPrefix: string;
  team: Array<{ id: string; name: string }>;
  defaults: AppointmentDefaults;
  /** Demande liée (rendez-vous noté depuis sa fiche). */
  leadId?: string;
  /** Rendez-vous modifié. */
  id?: string;
}) {
  const f = (name: string) => `${idPrefix}-${name}`;
  return (
    <>
      {leadId ? <input type="hidden" name="leadId" value={leadId} /> : null}
      {id ? <input type="hidden" name="id" value={id} /> : null}
      <div className="grid gap-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
        <label className="flex flex-col gap-1 text-sm" htmlFor={f("type")}>
          <span className="font-semibold">Type</span>
          <select id={f("type")} name="type" className="control" defaultValue={defaults.kind}>
            {APPOINTMENT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {APPOINTMENT_KIND_LABELS[kind]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm" htmlFor={f("titre")}>
          <span className="font-semibold">Titre</span>
          <input id={f("titre")} name="titre" className="control" required maxLength={120} defaultValue={defaults.title} placeholder="Ex. : visite pour devis, rappeler Mme Martin" />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,9rem)_minmax(0,9rem)]">
        <label className="col-span-2 flex flex-col gap-1 text-sm sm:col-span-1" htmlFor={f("date")}>
          <span className="font-semibold">Jour</span>
          <input id={f("date")} type="date" name="date" className="control" required defaultValue={defaults.date} />
        </label>
        <label className="flex flex-col gap-1 text-sm" htmlFor={f("debut")}>
          <span className="font-semibold">Début</span>
          <input id={f("debut")} type="time" name="debut" className="control" required step={300} defaultValue={defaults.start} />
        </label>
        <label className="flex flex-col gap-1 text-sm" htmlFor={f("fin")}>
          <span className="font-semibold">Fin</span>
          <input id={f("fin")} type="time" name="fin" className="control" required step={300} defaultValue={defaults.end} />
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm" htmlFor={f("personne")}>
          <span className="font-semibold">Qui y va (ou qui est pris)</span>
          <select id={f("personne")} name="personne" className="control" defaultValue={defaults.assigneeId}>
            {team.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm" htmlFor={f("lieu")}>
          <span className="font-semibold">Lieu (facultatif)</span>
          <input id={f("lieu")} name="lieu" className="control" maxLength={120} defaultValue={defaults.place} placeholder="Commune, ou « au téléphone »" />
        </label>
      </div>
      <label className="flex flex-col gap-1 text-sm" htmlFor={f("notes")}>
        <span className="font-semibold">Note (facultatif)</span>
        <textarea id={f("notes")} name="notes" className="control" rows={2} maxLength={1000} defaultValue={defaults.notes} />
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="forcer" className="mt-0.5 size-4" />
        <span>Enregistrer quand même si la personne est déjà prise sur ce créneau</span>
      </label>
      <p className="field-hint">Visible par toute l&apos;équipe. Évitez d&apos;y noter un numéro de téléphone ou une adresse complète : ils sont sur la fiche de la demande.</p>
    </>
  );
}
