import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppointmentFields } from "@/components/agenda/appointment-fields";
import { ActionForm } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { Card, PageHeader } from "@/components/ui/page";
import { getDb } from "@/db";
import { APPOINTMENT_KIND_LABELS, APPOINTMENT_STATUS_LABELS, getAppointment, listTeam, localDateKey, mondayOf } from "@/lib/agenda";
import { requirePermission } from "@/lib/dashboard/context";
import { formatDate, formatTime } from "@/lib/dashboard/format";
import { getSetting } from "@/lib/settings";
import { appointmentStatusAction, updateAppointmentAction } from "../actions";

export const metadata: Metadata = { title: "Rendez-vous" };

type Props = { params: Promise<{ id: string }> };

/** Fiche d'un rendez-vous : détails, et pour qui peut le modifier, déplacer, marquer fait, annuler. */
export default async function AppointmentPage({ params }: Props) {
  const user = await requirePermission("agenda:manage");
  const db = getDb();
  const data = await getAppointment(db, user, (await params).id);
  if (!data) notFound();
  const { appointment: a, assigneeName, leadHref, firstName, canEdit } = data;
  const { fuseau } = await getSetting(db, "horaires");
  const day = localDateKey(a.startsAt, fuseau);
  const editable = canEdit && a.status === "prevu";
  const team = editable ? await listTeam(db) : [];

  return (
    <div className="page-container" data-size="narrow">
      <PageHeader
        title={a.title}
        eyebrow={APPOINTMENT_KIND_LABELS[a.kind]}
        back={{ href: `/agenda?semaine=${mondayOf(day)}`, label: "Agenda" }}
        actions={<Badge tone={a.status === "fait" ? "success" : a.status === "annule" ? "neutral" : "info"}>{APPOINTMENT_STATUS_LABELS[a.status]}</Badge>}
      />

      <Card className="mb-6">
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]">
          <dt className="text-muted-foreground">Quand</dt>
          <dd className="font-semibold">
            {formatDate(a.startsAt, "long")}, {formatTime(a.startsAt)}–{formatTime(a.endsAt)}
          </dd>
          <dt className="text-muted-foreground">Qui</dt>
          <dd>{assigneeName}</dd>
          {a.place ? (
            <>
              <dt className="text-muted-foreground">Lieu</dt>
              <dd>{a.place}</dd>
            </>
          ) : null}
          {leadHref ? (
            <>
              <dt className="text-muted-foreground">Demande</dt>
              <dd>
                <Link href={leadHref} className="underline underline-offset-4">
                  {firstName ?? "Ouvrir la fiche"}
                </Link>
              </dd>
            </>
          ) : null}
          {a.notes ? (
            <>
              <dt className="text-muted-foreground">Note</dt>
              <dd className="whitespace-pre-line">{a.notes}</dd>
            </>
          ) : null}
        </dl>
      </Card>

      {editable ? (
        <>
          <Card title="Déplacer ou modifier" className="mb-6">
            <ActionForm action={updateAppointmentAction} submitLabel="Enregistrer les changements">
              <AppointmentFields
                idPrefix="modifier"
                id={a.id}
                team={team}
                defaults={{
                  kind: a.kind,
                  title: a.title,
                  date: day,
                  start: formatTime(a.startsAt),
                  end: formatTime(a.endsAt),
                  assigneeId: a.assigneeId,
                  place: a.place ?? "",
                  notes: a.notes ?? "",
                }}
              />
            </ActionForm>
          </Card>
          <div className="flex flex-wrap gap-6">
            <ActionForm action={appointmentStatusAction} submitLabel="Marquer comme fait" submitVariant="secondary">
              <input type="hidden" name="id" value={a.id} />
              <input type="hidden" name="statut" value="fait" />
              {a.leadId ? <input type="hidden" name="leadId" value={a.leadId} /> : null}
            </ActionForm>
            <ActionForm action={appointmentStatusAction} submitLabel="Annuler le rendez-vous" submitVariant="danger">
              <input type="hidden" name="id" value={a.id} />
              <input type="hidden" name="statut" value="annule" />
              {a.leadId ? <input type="hidden" name="leadId" value={a.leadId} /> : null}
            </ActionForm>
          </div>
        </>
      ) : canEdit ? null : (
        <p className="text-sm text-muted-foreground">Seuls la personne qui l&apos;a noté, celle qui l&apos;assure et le propriétaire peuvent le modifier.</p>
      )}
    </div>
  );
}
