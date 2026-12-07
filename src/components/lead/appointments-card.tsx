/**
 * Carte « Rendez-vous » de la fiche d'une demande : rendez-vous de l'agenda liés à la demande et
 * formulaire pour en noter un (visite, rappel…). Le même créneau apparaît dans l'agenda de l'équipe.
 */
import Link from "next/link";
import { createAppointmentAction } from "@/app/(dashboard)/agenda/actions";
import { AppointmentFields } from "@/components/agenda/appointment-fields";
import { ActionForm } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/page";
import { APPOINTMENT_KIND_LABELS, APPOINTMENT_STATUS_LABELS } from "@/lib/agenda";
import { formatDate, formatTime } from "@/lib/dashboard/format";
import type { LeadView } from "@/lib/dashboard/lead";

export function AppointmentsCard({ view }: { view: LeadView }) {
  if (view.appointments.length === 0 && !view.canBook) return null;
  const firstName = view.contact.firstName?.trim();
  return (
    <Card id="rendez-vous" title="Rendez-vous" actions={<Link href="/agenda" className="text-sm underline underline-offset-4">Agenda</Link>}>
      {view.appointments.length > 0 ? (
        <ul className="mb-4 flex flex-col gap-2 text-sm">
          {view.appointments.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2">
              <Link href={`/agenda/${a.id}`} className="underline underline-offset-4">
                <span className="font-semibold">
                  {formatDate(a.startsAt)}, {formatTime(a.startsAt)}–{formatTime(a.endsAt)}
                </span>{" "}
                · {APPOINTMENT_KIND_LABELS[a.kind]} · {a.assigneeName}
              </Link>
              <Badge tone={a.status === "fait" ? "success" : a.status === "annule" ? "neutral" : "info"}>{APPOINTMENT_STATUS_LABELS[a.status]}</Badge>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-4 text-sm text-muted-foreground">Aucun rendez-vous noté.</p>
      )}
      {view.canBook ? (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">Noter un rendez-vous</summary>
          <ActionForm action={createAppointmentAction} submitLabel="Enregistrer le rendez-vous" resetOnSuccess className="mt-3">
            <AppointmentFields
              idPrefix="rdv-demande"
              leadId={view.lead.id}
              team={view.team}
              defaults={{
                kind: "visite",
                title: firstName ? `Visite pour devis, ${firstName}` : "Visite pour devis",
                date: view.booking.date,
                start: "09:00",
                end: "10:00",
                assigneeId: view.booking.assigneeId,
                place: view.lead.city ?? "",
                notes: "",
              }}
            />
          </ActionForm>
        </details>
      ) : null}
    </Card>
  );
}
