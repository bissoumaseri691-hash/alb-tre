import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { JobPhotoInput } from "@/components/admin/job-photo-input";
import { ActionForm } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { Card, PageHeader } from "@/components/ui/page";
import { getDb } from "@/db";
import { requirePermission } from "@/lib/dashboard/context";
import { JOB_STATUS_LABELS, formatDateTime, serviceLabel } from "@/lib/dashboard/format";
import { loadLeadPhotos, type LeadPhotosView } from "@/lib/dashboard/lead";
import { getJobForUser, readChecklist } from "@/lib/jobs";
import { captureError } from "@/lib/observability";
import { getSignedPhotoUrls, isPhotoStorageConfigured } from "@/lib/storage";
import { cancelJobAction, checklistAction, completeJobAction, jobDetailsAction, uploadJobPhotosAction } from "../actions";

export const metadata: Metadata = { title: "Intervention" };

type Props = { params: Promise<{ id: string }> };

/** Fiche d'intervention, pensée pour le téléphone : adresse, appel, check-list, photos, fin. */
export default async function JobPage({ params }: Props) {
  const user = await requirePermission("jobs:manage");
  const data = await getJobForUser(getDb(), user, (await params).id);
  if (!data) notFound();
  const { job, lead, contact, team } = data;
  const open = job.status === "planifie" || job.status === "en_cours";
  const signer = isPhotoStorageConfigured() ? (paths: string[]) => getSignedPhotoUrls(paths) : null;
  const [before, after] = await Promise.all([loadLeadPhotos(job.photosBefore, signer, captureError), loadLeadPhotos(job.photosAfter, signer, captureError)]);
  const checklist = readChecklist(job);
  const name = [contact.firstName, contact.lastName].filter(Boolean).join(" ") || "Client";
  const address = lead.addressLabel ?? lead.addressRaw ?? [lead.postcode, lead.city].filter(Boolean).join(" ");

  return (
    <div className="page-container" data-size="narrow">
      <PageHeader
        title={job.scheduledAt ? `Intervention du ${formatDateTime(job.scheduledAt)}` : "Intervention"}
        description={
          <>
            <Link href={`/leads/${lead.id}`} className="underline underline-offset-4">
              {name}
            </Link>
            {` · ${serviceLabel(lead.service)}`}
          </>
        }
        actions={<Badge tone={job.status === "termine" ? "success" : job.status === "annule" ? "neutral" : "info"}>{JOB_STATUS_LABELS[job.status]}</Badge>}
      />

      <div className="flex flex-col gap-4">
        <Card title="Sur place">
          <dl className="grid gap-1 text-sm sm:grid-cols-[8rem_1fr]">
            <dt className="text-muted-foreground">Adresse</dt>
            <dd>
              {address ? (
                <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
                  {address}
                </a>
              ) : (
                "Non renseignée"
              )}
            </dd>
            <dt className="text-muted-foreground">Téléphone</dt>
            <dd>{contact.phoneE164 ? <a href={`tel:${contact.phoneE164}`} className="font-semibold underline underline-offset-4">{contact.phone ?? contact.phoneE164}</a> : "Non renseigné"}</dd>
            <dt className="text-muted-foreground">Équipe</dt>
            <dd>{team.map((p) => p.name).join(", ") || "—"}</dd>
          </dl>
        </Card>

        <Card title="Check-list">
          {checklist.length === 0 ? (
            <p className="text-sm text-muted-foreground">Pas de check-list.</p>
          ) : (
            <ActionForm action={checklistAction} submitLabel="Enregistrer la check-list">
              <input type="hidden" name="jobId" value={job.id} />
              <ul className="flex flex-col gap-2 text-sm">
                {checklist.map((item, i) => (
                  <li key={`${item.label}-${i}`}>
                    <label className="flex items-center gap-3">
                      <input type="checkbox" name="fait" value={i} defaultChecked={item.fait} disabled={!open} className="size-5" />
                      {item.label}
                    </label>
                  </li>
                ))}
              </ul>
            </ActionForm>
          )}
        </Card>

        <PhotoCard title="Photos avant" photos={before} jobId={job.id} moment="avant" canAdd={job.status !== "annule"} />
        <PhotoCard title="Photos après" photos={after} jobId={job.id} moment="apres" canAdd={job.status !== "annule"} />

        <Card title="Fin de l'intervention">
          <ActionForm action={jobDetailsAction} submitLabel="Enregistrer">
            <input type="hidden" name="jobId" value={job.id} />
            <label className="flex items-start gap-3 text-sm">
              <input type="checkbox" name="accordPhotos" defaultChecked={job.photoReuseConsent} className="mt-0.5 size-5" />
              <span>
                <span className="font-semibold">Le client accepte que ses photos servent à notre publicité</span>
                <span className="field-hint block">À demander au client ; sans son accord, les photos ne servent qu&apos;au suivi.</span>
              </span>
            </label>
            <label className="mt-3 flex flex-col gap-1 text-sm">
              <span className="font-semibold">Durée réelle (minutes)</span>
              <input name="dureeReelle" inputMode="numeric" className="control w-40" defaultValue={job.actualMinutes ?? ""} />
            </label>
          </ActionForm>
          {open ? (
            <div className="mt-4 border-t border-border pt-4">
              {job.photosAfter.length === 0 ? <Alert tone="info" className="mb-3">Ajoutez au moins une photo « après » pour terminer.</Alert> : null}
              <ActionForm action={completeJobAction} submitLabel="Terminer l'intervention" submitVariant="primary">
                <input type="hidden" name="jobId" value={job.id} />
              </ActionForm>
            </div>
          ) : job.completedAt ? (
            <p className="mt-3 text-sm text-muted-foreground">Terminée le {formatDateTime(job.completedAt)}.</p>
          ) : null}
        </Card>

        {open ? (
          <Card title="Annuler l'intervention">
            <ActionForm action={cancelJobAction} submitLabel="Annuler l'intervention" submitVariant="danger">
              <input type="hidden" name="jobId" value={job.id} />
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-semibold">Motif</span>
                <input name="motif" className="control" required minLength={3} maxLength={500} placeholder="Ex. : client absent, à replanifier" />
              </label>
            </ActionForm>
          </Card>
        ) : null}
      </div>
    </div>
  );
}

function PhotoCard({ title, photos, jobId, moment, canAdd }: { title: string; photos: LeadPhotosView; jobId: string; moment: "avant" | "apres"; canAdd: boolean }) {
  return (
    <Card title={title}>
      {photos.status === "indisponible" ? (
        <Alert tone="warning" className="mb-3">
          {photos.count} photo(s), mais le stockage {photos.reason === "non_configure" ? "n'est pas configuré" : "ne répond pas"} : affichage impossible pour l&apos;instant.
        </Alert>
      ) : photos.status === "ok" ? (
        <ul className="mb-3 grid grid-cols-3 gap-2">
          {photos.photos.map((photo, i) => (
            <li key={photo.url}>
              <a href={photo.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="block overflow-hidden rounded-card border border-border">
                {photo.heic ? (
                  <span className="flex aspect-square items-center justify-center bg-muted p-2 text-center text-xs text-muted-foreground">{`Photo ${i + 1} (HEIC)`}</span>
                ) : (
                  // Lien signé et temporaire vers un bucket privé : pas d'optimisation d'image.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={photo.url} alt={`${title} ${i + 1}`} loading="lazy" referrerPolicy="no-referrer" className="aspect-square w-full object-cover" />
                )}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-3 text-sm text-muted-foreground">Aucune photo.</p>
      )}
      {canAdd ? (
        <ActionForm action={uploadJobPhotosAction} submitLabel="Ajouter" resetOnSuccess>
          <input type="hidden" name="jobId" value={jobId} />
          <input type="hidden" name="moment" value={moment} />
          <JobPhotoInput id={`photos-${moment}`} label={moment === "avant" ? "Prendre ou choisir des photos avant" : "Prendre ou choisir des photos après"} />
        </ActionForm>
      ) : null}
    </Card>
  );
}
