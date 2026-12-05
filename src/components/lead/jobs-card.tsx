/**
 * Carte « Interventions » de la fiche d'une demande : interventions planifiées ou passées et
 * formulaire pour en planifier une (date, heure, équipe).
 */
import Link from "next/link";
import { planJobAction } from "@/app/(dashboard)/interventions/actions";
import { ActionForm } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/page";
import { JOB_STATUS_LABELS, formatDateTime } from "@/lib/dashboard/format";
import type { LeadView } from "@/lib/dashboard/lead";

export function JobsCard({ view }: { view: LeadView }) {
  if (view.jobs.length === 0 && !view.canPlanJobs) return null;
  return (
    <Card id="interventions" title="Interventions">
      {view.jobs.length > 0 ? (
        <ul className="mb-4 flex flex-col gap-2 text-sm">
          {view.jobs.map((job) => (
            <li key={job.id} className="flex flex-wrap items-center justify-between gap-2">
              <Link href={`/interventions/${job.id}`} className="font-semibold underline underline-offset-4">
                {job.scheduledAt ? formatDateTime(job.scheduledAt) : "Date à fixer"}
              </Link>
              <Badge tone={job.status === "termine" ? "success" : job.status === "annule" ? "neutral" : "info"}>{JOB_STATUS_LABELS[job.status]}</Badge>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-4 text-sm text-muted-foreground">Aucune intervention planifiée.</p>
      )}
      {view.canPlanJobs ? (
        <ActionForm action={planJobAction} submitLabel="Planifier l'intervention">
          <input type="hidden" name="leadId" value={view.lead.id} />
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Date et heure</span>
            <input type="datetime-local" name="date" className="control" required />
          </label>
          {view.assignees.length > 0 ? (
            <fieldset className="mt-3 text-sm">
              <legend className="mb-1 font-semibold">Équipe</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {view.assignees.map((p) => (
                  <label key={p.id} className="flex items-center gap-2">
                    <input type="checkbox" name="equipe" value={p.id} className="size-4" defaultChecked={p.id === view.lead.assignedTo} />
                    {p.name}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <p className="field-hint mt-2">Vous serez l&apos;équipe de cette intervention.</p>
          )}
        </ActionForm>
      ) : null}
    </Card>
  );
}
