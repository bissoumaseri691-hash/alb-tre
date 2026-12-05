import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { IconCalendar } from "@/components/ui/icons";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { getDb } from "@/db";
import { requirePermission } from "@/lib/dashboard/context";
import { JOB_STATUS_LABELS, formatDateTime, serviceLabel } from "@/lib/dashboard/format";
import { listJobsForUser, type JobListItem } from "@/lib/jobs";

export const metadata: Metadata = { title: "Interventions" };

/** Planning : interventions à venir ou en cours, puis celles des 30 derniers jours. */
export default async function InterventionsPage() {
  const user = await requirePermission("jobs:manage");
  const items = await listJobsForUser(getDb(), user);
  const open = items.filter((j) => j.status === "planifie" || j.status === "en_cours");
  const closed = items.filter((j) => j.status === "termine" || j.status === "annule").reverse();

  return (
    <div className="page-container" data-size="narrow">
      <PageHeader title="Interventions" description="Planning, check-list et photos avant / après. On planifie une intervention depuis la fiche d'une demande." />
      {items.length === 0 ? (
        <EmptyState icon={<IconCalendar />} title="Aucune intervention" description="Planifiez la première depuis la fiche d'une demande signée (carte « Interventions »)." />
      ) : (
        <div className="flex flex-col gap-8">
          <JobList title="À venir et en cours" items={open} empty="Rien de prévu." />
          <JobList title="Terminées ou annulées (30 derniers jours)" items={closed} empty="Aucune pour l'instant." />
        </div>
      )}
    </div>
  );
}

function JobList({ title, items, empty }: { title: string; items: JobListItem[]; empty: string }) {
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold">{title}</h2>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((job) => (
            <li key={job.id}>
              <Link href={`/interventions/${job.id}`} className="card flex flex-wrap items-center justify-between gap-3 p-4 no-underline hover:border-foreground/30">
                <span className="flex flex-col">
                  <span className="font-semibold">{job.scheduledAt ? formatDateTime(job.scheduledAt) : "Date à fixer"}</span>
                  <span className="text-sm text-muted-foreground">
                    {[job.firstName ?? "Sans prénom", serviceLabel(job.service), job.city].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  {job.photos > 0 ? <span className="text-xs text-muted-foreground">{job.photos} photo(s)</span> : null}
                  <Badge tone={job.status === "termine" ? "success" : job.status === "annule" ? "neutral" : "info"}>{JOB_STATUS_LABELS[job.status]}</Badge>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
