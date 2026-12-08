import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { getDb } from "@/db";
import { DeleteContactButton } from "@/components/lead/delete-contact";
import { StatusFields } from "@/components/lead/status-fields";
import { ActionForm } from "@/components/ui/action-form";
import { buttonClasses } from "@/components/ui/button";
import { LeadStatusBadge, Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { IconCamera, IconFileText, IconMail, IconPhone, IconRefresh } from "@/components/ui/icons";
import { Card, EmptyState, PageHeader } from "@/components/ui/page";
import { requireLeadAccess } from "@/lib/dashboard/context";
import { originChannel, readLeadOrigin } from "@/lib/crm/origin";
import { describeWindowDetails, isWindowService, windowPaneCount } from "@/lib/domain";
import { readWindowDetails } from "@/lib/domain/window-details";
import { sitePageLabel } from "@/lib/site/pages";
import {
  CONTACT_TYPE_LABELS,
  MESSAGE_STATUS_LABELS,
  formatDate,
  formatDateTime,
  formatDistanceKm,
  formatPhone,
  formatRelativeTime,
  formatSurfaceM2,
  leadSourceLabel,
  messageChannelLabel,
  segmentLabel,
  serviceLabel,
  EMPTY_VALUE,
} from "@/lib/dashboard/format";
import { loadLeadPhotos, loadLeadView, type LeadPhotosView, type LeadView } from "@/lib/dashboard/lead";
import { CALL_BLOCKED_LABELS, quoteFieldLabel } from "@/lib/dashboard/lead-model";
import { QuoteCard } from "@/components/lead/quote-card";
import { JobsCard } from "@/components/lead/jobs-card";
import { AppointmentsCard } from "@/components/lead/appointments-card";
import {
  LOSS_REASON_LABELS,
  REJECTION_REASON_LABELS,
  SERVICES,
  SERVICE_KEYS,
  SOILING_LEVELS,
  SOILING_LEVEL_LABELS,
} from "@/lib/domain";
import { TEMPLATE_LABELS } from "@/lib/messaging";
import { captureError } from "@/lib/observability";
import { getSignedPhotoUrls, isPhotoStorageConfigured } from "@/lib/storage";
import {
  addNoteAction,
  assignAction,
  changeStatusAction,
  deleteContactAction,
  relaunchAction,
  updateFicheAction,
} from "./actions";

export const metadata: Metadata = { title: "Fiche lead" };

/** Où la case de consentement a été cochée. */
const CONSENT_CHANNEL_LABELS: Record<string, string> = {
  meta_form: "formulaire de la publicité Meta",
  site_form: "formulaire du site",
  saisie_manuelle: "accord donné à l'équipe, saisi à la main",
};

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function LeadPage({ params, searchParams }: Props) {
  const { id } = await params;
  const created = parseCreatedNotice(await searchParams);
  const { user } = await requireLeadAccess(id);
  const view = await loadLeadView(getDb(), user, id);
  if (!view) notFound();
  const { lead, contact } = view;
  const photos = await loadLeadPhotos(lead.photos, isPhotoStorageConfigured() ? (paths) => getSignedPhotoUrls(paths) : null, captureError);
  const now = new Date();
  const fullName = contact.anonymizedAt
    ? "Contact anonymisé"
    : [contact.firstName, contact.lastName].filter(Boolean).join(" ") || "Sans nom";

  return (
    <div className="page-container">
      <PageHeader
        back={{ href: "/pipeline", label: "Pipeline" }}
        eyebrow={`${leadSourceLabel(lead.source)} · reçue ${formatRelativeTime(lead.receivedAt, now)}`}
        title={fullName}
        description={serviceLabel(lead.service)}
        actions={<LeadStatusBadge status={lead.status} />}
      />

      {created ? <CreatedNotice notice={created} canSeeAll={view.canAssign} /> : null}
      {contact.anonymizedAt ? (
        <Alert tone="info" className="mb-4" title={`Anonymisé le ${formatDate(contact.anonymizedAt)} (purge RGPD)`}>
          Aucune activité depuis 3 ans : nom, coordonnées, messages, historique et photos ont été effacés. Le devis numéroté et
          ses montants sont gardés pour la numérotation et les statistiques de prix.
        </Alert>
      ) : null}
      {lead.status === "rejete" && lead.rejectionReason ? (
        <Alert tone="danger" className="mb-4" title={`Rejetée : ${REJECTION_REASON_LABELS[lead.rejectionReason]}`}>
          {lead.statusReasonDetail}
        </Alert>
      ) : null}
      {lead.status === "perdu" && lead.lossReason ? (
        <Alert tone="warning" className="mb-4" title={`Perdue : ${LOSS_REASON_LABELS[lead.lossReason]}`}>
          {lead.statusReasonDetail}
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <FicheCard view={view} />
          {view.aiSummary || lead.customerMessage ? <RequestCard view={view} /> : null}
          <WindowsCard options={lead.options} />
          <OriginCard rawPayload={lead.rawPayload} />
          <PhotosCard photos={photos} />
          <MessagesCard view={view} />
          <QuoteCard quote={view.latestQuote} count={view.quotesCount} canDecide={view.canDecideQuotes} />
          <JobsCard view={view} />
          <AppointmentsCard view={view} />
          <TimelineCard view={view} />
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <ContactCard view={view} />
          {view.otherLeads.length > 0 ? <OtherLeadsCard view={view} /> : null}
          <StatusCard view={view} />
          {view.canEdit ? (
            <Card title="Note d'appel">
              <ActionForm action={addNoteAction} submitLabel="Ajouter la note" resetOnSuccess>
                <input type="hidden" name="leadId" value={lead.id} />
                <label htmlFor="note" className="sr-only">
                  Note d&apos;appel
                </label>
                <textarea id="note" name="note" className="control" rows={4} maxLength={5000} required placeholder="Ce qui a été dit, ce qui est convenu…" />
              </ActionForm>
            </Card>
          ) : null}
          {view.canAssign ? <AssignCard view={view} /> : null}
          {view.canRelaunch ? (
            <Card title="Traitement automatique" description="Renvoie la demande à l'agent 1 (après un arrêt de l'agent ou une erreur).">
              <ActionForm action={relaunchAction} submitLabel={<><IconRefresh />Relancer le traitement</>} submitVariant="secondary">
                <input type="hidden" name="leadId" value={lead.id} />
              </ActionForm>
            </Card>
          ) : null}
          {view.rgpd ? <RgpdCard leadId={lead.id} summary={view.rgpd} /> : null}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Item({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div>
      <dt className="description-term">{term}</dt>
      <dd className="description-value">{children}</dd>
    </div>
  );
}

function FicheCard({ view }: { view: LeadView }) {
  const { lead } = view;
  const place = lead.addressLabel ?? ([lead.addressRaw, [lead.postcode, lead.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || EMPTY_VALUE);
  const floor =
    lead.floor === null ? EMPTY_VALUE : `${lead.floor <= 0 ? "Rez-de-chaussée" : `${lead.floor}ᵉ étage`}${lead.hasElevator === null ? "" : lead.hasElevator ? ", ascenseur" : ", sans ascenseur"}`;
  const desired = [lead.desiredDate ? formatDate(lead.desiredDate) : null, lead.desiredDateText].filter(Boolean).join(" · ") || EMPTY_VALUE;

  return (
    <Card title="Fiche de chiffrage">
      {view.missing.length > 0 ? (
        <Alert tone="warning" className="mb-4" title="Informations manquantes pour chiffrer">
          {view.missing.map(quoteFieldLabel).join(", ")}
        </Alert>
      ) : null}
      <dl className="description-list grid-cols-2" data-columns="2">
        <Item term="Prestation">{serviceLabel(lead.service)}</Item>
        <Item term="Segment">{segmentLabel(lead.segment)}</Item>
        {isWindowService(lead.service) ? (
          // Vitres : chiffrées au nombre de vitres (le détail par type est dans l'encart « Vitres »).
          <Item term="Nombre de vitres">{lead.quantity ? `${lead.quantity} vitre${lead.quantity > 1 ? "s" : ""}` : "À demander au client"}</Item>
        ) : (
          <>
            <Item term="Surface">{formatSurfaceM2(lead.surfaceM2)}</Item>
            <Item term="Pièces / quantité">{[lead.rooms ? `${lead.rooms} pièce(s)` : null, lead.quantity ? `quantité ${lead.quantity}` : null].filter(Boolean).join(" · ") || EMPTY_VALUE}</Item>
          </>
        )}
        <Item term="Salissure">{lead.soilingLevel ? SOILING_LEVEL_LABELS[lead.soilingLevel] : EMPTY_VALUE}</Item>
        <Item term="Date souhaitée">{desired}</Item>
        <Item term="Étage">{floor}</Item>
        <Item term="Lieu">{place}</Item>
        <Item term="Distance du dépôt">{formatDistanceKm(lead.distanceKm)}</Item>
      </dl>

      {view.canEdit ? (
        <details className="mt-4 border-t border-border pt-3">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-brand-ink">Modifier la fiche</summary>
          <ActionForm action={updateFicheAction} submitLabel="Enregistrer la fiche" className="mt-3">
            <input type="hidden" name="leadId" value={lead.id} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Select name="service" label="Prestation" value={lead.service} options={SERVICE_KEYS.map((k) => [k, SERVICES[k].label])} />
              <Text name="surfaceM2" label="Surface (m²)" value={lead.surfaceM2} inputMode="decimal" />
              <Text name="rooms" label="Pièces" value={lead.rooms} inputMode="numeric" />
              <Text name="quantity" label="Quantité" value={lead.quantity} inputMode="numeric" />
              <Select name="soilingLevel" label="Salissure" value={lead.soilingLevel} options={SOILING_LEVELS.map((s) => [s, SOILING_LEVEL_LABELS[s]])} />
              <Text name="desiredDate" label="Date souhaitée" value={lead.desiredDate} type="date" />
              <Text name="desiredDateText" label="Date (en clair)" value={lead.desiredDateText} placeholder="Dès que possible…" />
              <Text name="floor" label="Étage (0 = RDC)" value={lead.floor} inputMode="numeric" />
              <Select name="hasElevator" label="Ascenseur" value={lead.hasElevator === null ? null : lead.hasElevator ? "oui" : "non"} options={[["oui", "Oui"], ["non", "Non"]]} />
              <Text name="addressRaw" label="Adresse" value={lead.addressRaw} />
              <Text name="postcode" label="Code postal" value={lead.postcode} inputMode="numeric" />
              <Text name="city" label="Ville" value={lead.city} />
            </div>
          </ActionForm>
        </details>
      ) : null}
    </Card>
  );
}

function Text({
  name,
  label,
  value,
  type = "text",
  inputMode,
  placeholder,
}: {
  name: string;
  label: string;
  value: string | number | null;
  type?: string;
  inputMode?: "decimal" | "numeric";
  placeholder?: string;
}) {
  const id = `fiche-${name}`;
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <input id={id} name={name} type={type} inputMode={inputMode} className="control" defaultValue={value === null ? "" : String(value)} placeholder={placeholder} />
    </div>
  );
}

function Select({ name, label, value, options }: { name: string; label: string; value: string | null; options: Array<[string, string]> }) {
  const id = `fiche-${name}`;
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <select id={id} name={name} className="control" defaultValue={value ?? ""}>
        <option value="">Non renseigné</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}

function RequestCard({ view }: { view: LeadView }) {
  const { lead } = view;
  return (
    <Card title="Demande du client">
      {view.aiSummary ? (
        <div className="mb-4 rounded-card border border-dashed border-input bg-muted/50 p-3">
          <p className="mb-1 flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            <Badge tone="info">Généré par l&apos;IA</Badge> résumé à vérifier
          </p>
          <p className="text-sm">{view.aiSummary}</p>
        </div>
      ) : null}
      {lead.customerMessage ? (
        <blockquote className="border-l-4 border-border pl-3 text-sm whitespace-pre-wrap text-foreground">
          {lead.customerMessage}
        </blockquote>
      ) : null}
    </Card>
  );
}

/** Origine d'une demande du site (`leads.raw_payload.origin`) : canal, page d'arrivée, page du formulaire. */
function OriginCard({ rawPayload }: { rawPayload: unknown }) {
  const origin = readLeadOrigin(rawPayload);
  if (!origin) return null;
  const campaign = [origin.utm.campaign, origin.utm.content, origin.utm.term].filter(Boolean).join(" · ");
  return (
    <Card title="Origine" description="D'où vient la personne, d'après sa visite sur le site.">
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {[
          ["Arrivée par", originChannel(origin)],
          ["Campagne", campaign || null],
          ["Première page vue", origin.landing ? sitePageLabel(origin.landing) : null],
          ["Formulaire rempli sur", origin.page ? sitePageLabel(origin.page) : null],
        ]
          .filter((row): row is [string, string] => row[1] !== null)
          .map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4 border-b border-border py-1.5">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-right font-medium">{value}</dd>
            </div>
          ))}
      </dl>
    </Card>
  );
}

/** Détail des vitres saisi sur le formulaire du site (`leads.options.vitres`). */
function WindowsCard({ options }: { options: unknown }) {
  const details = readWindowDetails(options);
  if (!details) return null;
  const total = windowPaneCount(details);
  return (
    <Card title="Vitres" description={total > 0 ? `${total} vitre(s) déclarée(s) par le client.` : "Détail donné par le client."}>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {describeWindowDetails(details).map((line) => (
          <div key={line.label} className="flex justify-between gap-4 border-b border-border py-1.5">
            <dt className="text-muted-foreground">{line.label}</dt>
            <dd className="text-right font-medium">{line.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function PhotosCard({ photos }: { photos: LeadPhotosView }) {
  if (photos.status === "aucune") return null;
  if (photos.status === "indisponible") {
    return (
      <Card title="Photos">
        <Alert tone="warning">
          {photos.count > 1 ? `${photos.count} photos jointes` : "1 photo jointe"}, mais{" "}
          {photos.reason === "non_configure" ? "le stockage des photos n'est pas configuré" : "le stockage des photos ne répond pas"} : impossible
          de les afficher pour l&apos;instant.
        </Alert>
      </Card>
    );
  }
  return (
    <Card title="Photos" description="Jointes par le client. Liens temporaires (15 minutes) : rechargez la page pour les renouveler.">
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {photos.photos.map((photo, i) => (
          <li key={photo.url}>
            <a
              href={photo.url}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
              className="block overflow-hidden rounded-card border border-border"
            >
              {photo.heic ? (
                <span className="flex aspect-square flex-col items-center justify-center gap-1 bg-muted p-2 text-center text-sm text-muted-foreground">
                  <IconCamera />
                  {`Photo ${i + 1} (HEIC) : ouvrir`}
                </span>
              ) : (
                // Lien signé et temporaire vers un bucket privé : pas d'optimisation d'image (next/image la mettrait en cache).
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={photo.url}
                  alt={`Photo ${i + 1} jointe par le client`}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="aspect-square w-full object-cover"
                />
              )}
            </a>
          </li>
        ))}
      </ul>
      {photos.missing > 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          {photos.missing > 1 ? `${photos.missing} photos sont introuvables` : "1 photo est introuvable"} dans le stockage.
        </p>
      ) : null}
    </Card>
  );
}

function RgpdCard({ leadId, summary }: { leadId: string; summary: NonNullable<LeadView["rgpd"]> }) {
  return (
    <Card title="Données personnelles" description="Droit d'accès et droit à l'effacement (RGPD), pour la personne : toutes ses demandes comprises.">
      <div className="flex flex-col gap-3">
        <a href={`/leads/${leadId}/export`} download className={buttonClasses({ variant: "secondary", block: true })}>
          <IconFileText />
          Exporter ses données (JSON)
        </a>
        <DeleteContactButton action={deleteContactAction} leadId={leadId} summary={summary} />
      </div>
    </Card>
  );
}

function MessagesCard({ view }: { view: LeadView }) {
  return (
    <Card title="Messages" description="Destinataires masqués. Tout message automatique commence par la mention « Assistant automatique ».">
      {view.messages.length === 0 ? (
        <EmptyState icon={<IconMail />} title="Aucun message" />
      ) : (
        <ul className="flex flex-col gap-3">
          {view.messages.map((m) => (
            <li key={m.id} className="rounded-card border border-border p-3">
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Badge tone={m.status === "envoye" ? "success" : m.status === "bloque" || m.status === "echec" ? "danger" : m.status === "en_attente_validation" ? "warning" : "neutral"}>
                  {MESSAGE_STATUS_LABELS[m.status as keyof typeof MESSAGE_STATUS_LABELS] ?? m.status}
                </Badge>
                <span>
                  {m.direction === "entrant" ? "Reçu" : "Envoyé"} par {messageChannelLabel(m.channel)}
                  {m.recipientMasked ? ` · ${m.recipientMasked}` : ""}
                </span>
                {m.templateKey ? <span>· {TEMPLATE_LABELS[m.templateKey as keyof typeof TEMPLATE_LABELS] ?? m.templateKey}</span> : null}
                <time className="ml-auto" dateTime={m.at.toISOString()}>
                  {formatDateTime(m.at)}
                </time>
              </div>
              {m.subject ? <p className="text-sm font-semibold">{m.subject}</p> : null}
              <p className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{m.content}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function TimelineCard({ view }: { view: LeadView }) {
  return (
    <Card title="Historique">
      <ol className="flex flex-col">
        {view.events.map((e) => (
          <li key={e.id} className="relative border-l-2 border-border pb-4 pl-4 last:pb-0">
            <span className={`absolute top-1 -left-[0.4375rem] size-3 rounded-full border-2 border-card ${e.kind === "status" ? "bg-brand" : e.kind === "note" ? "bg-info" : "bg-input"}`} aria-hidden="true" />
            <p className="text-sm font-medium">{e.label}</p>
            {e.detail ? <p className={`text-sm ${e.kind === "note" ? "whitespace-pre-wrap text-foreground" : "text-muted-foreground"}`}>{e.detail}</p> : null}
            <p className="text-xs text-muted-foreground">
              {e.actor} · <time dateTime={e.at.toISOString()}>{formatDateTime(e.at)}</time>
            </p>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function ContactCard({ view }: { view: LeadView }) {
  const { contact, call } = view;
  return (
    <Card title="Contact">
      <dl className="description-list">
        <Item term="Type">
          {CONTACT_TYPE_LABELS[contact.type]}
          {contact.companyName ? ` · ${contact.companyName}` : ""}
        </Item>
        <Item term="Email">{contact.email ? <a href={`mailto:${contact.email}`}>{contact.email}</a> : EMPTY_VALUE}</Item>
        <Item term="Téléphone">{formatPhone(contact.phoneE164)}</Item>
      </dl>
      <div className="mt-4">
        {call.allowed ? (
          <div className="flex flex-col gap-2">
            {isWindowService(view.lead.service) ? (
              <Link href={`/leads/${view.lead.id}/appel`} className="btn btn-primary btn-block">
                <IconPhone />
                Mode appel : script, prix, créneaux
              </Link>
            ) : null}
            <a href={call.tel} className={isWindowService(view.lead.service) ? "btn btn-secondary btn-block" : "btn btn-primary btn-block"}>
              <IconPhone />
              Appeler
            </a>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            <IconPhone className="mr-1 inline size-4" />
            {CALL_BLOCKED_LABELS[call.reason]}
          </p>
        )}
      </div>
      <div className="mt-4 border-t border-border pt-3 text-sm">
        {contact.oppositionAt ? (
          <p className="font-medium text-danger-strong">Opposition enregistrée le {formatDate(contact.oppositionAt)} : aucun message.</p>
        ) : null}
        {contact.consentAt ? (
          <details>
            <summary className="cursor-pointer text-muted-foreground">
              Consentement donné le {formatDateTime(contact.consentAt)}
              {contact.consentChannel ? ` (${CONSENT_CHANNEL_LABELS[contact.consentChannel] ?? contact.consentChannel})` : ""}
            </summary>
            <p className="mt-2 rounded-card bg-muted p-2 text-xs">{contact.consentText ?? EMPTY_VALUE}</p>
          </details>
        ) : (
          <p className="text-muted-foreground">Aucun consentement enregistré : les messages automatiques sont bloqués.</p>
        )}
      </div>
    </Card>
  );
}

function OtherLeadsCard({ view }: { view: LeadView }) {
  const n = view.otherLeads.length;
  return (
    <Card title="Autres demandes de ce contact">
      <ul className="flex flex-col divide-y divide-border text-sm" aria-label={`${n} autre${n > 1 ? "s" : ""} demande${n > 1 ? "s" : ""}`}>
        {view.otherLeads.map((other) => (
          <li key={other.id} className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <Link href={`/leads/${other.id}`} className="font-medium">
                {other.service}
              </Link>
              <p className="text-xs text-muted-foreground">
                {[other.city, other.source, `reçue le ${other.receivedOn}`].filter(Boolean).join(" · ")}
              </p>
            </div>
            <LeadStatusBadge status={other.status} className="shrink-0" />
          </li>
        ))}
      </ul>
    </Card>
  );
}

function StatusCard({ view }: { view: LeadView }) {
  return (
    <Card title="Statut" actions={<LeadStatusBadge status={view.lead.status} />}>
      {view.targets.length > 0 ? (
        <ActionForm action={changeStatusAction} submitLabel="Changer le statut">
          <input type="hidden" name="leadId" value={view.lead.id} />
          <StatusFields targets={view.targets} />
        </ActionForm>
      ) : (
        <p className="text-sm text-muted-foreground">
          {view.canEdit ? "Statut définitif : il ne peut plus changer." : "Lecture seule."}
        </p>
      )}
    </Card>
  );
}

function AssignCard({ view }: { view: LeadView }) {
  return (
    <Card title="Assignation" description={view.assigneeName ? `Assignée à ${view.assigneeName}.` : "Personne n'est assigné."}>
      <ActionForm action={assignAction} submitLabel="Assigner" submitVariant="secondary">
        <input type="hidden" name="leadId" value={view.lead.id} />
        <label htmlFor="assignee" className="sr-only">
          Personne
        </label>
        <select id="assignee" name="assignee" className="control" defaultValue={view.lead.assignedTo ?? ""}>
          <option value="">Personne</option>
          {view.assignees.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </ActionForm>
    </Card>
  );
}


// ---------------------------------------------------------------------------
// Bandeau après une saisie manuelle (`/leads/<id>?nouvelle=1&lieu=…&doublon=…`)
// ---------------------------------------------------------------------------

const GEOCODE_NOTICES: Record<string, string> = {
  ok: "Adresse localisée : zone et distance sont à jour.",
  deja_fait: "Adresse localisée : zone et distance sont à jour.",
  introuvable: "Adresse introuvable : vérifiez le code postal et la ville dans la fiche.",
  absent: "Pas d'adresse à localiser.",
  erreur: "Le service de localisation n'a pas répondu : zone et distance restent à vérifier.",
};

type CreatedNoticeData = { existing: boolean; geocode: string | null; duplicateOf: string | null };

function parseCreatedNotice(params: Record<string, string | string[] | undefined>): CreatedNoticeData | null {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const nouvelle = one(params.nouvelle);
  if (nouvelle !== "1" && nouvelle !== "existante") return null;
  const lieu = one(params.lieu);
  const doublon = one(params.doublon);
  return {
    existing: nouvelle === "existante",
    geocode: lieu && Object.hasOwn(GEOCODE_NOTICES, lieu) ? lieu : null,
    duplicateOf: doublon && /^[0-9a-f-]{36}$/i.test(doublon) ? doublon : null,
  };
}

function CreatedNotice({ notice, canSeeAll }: { notice: CreatedNoticeData; canSeeAll: boolean }) {
  if (notice.existing) {
    return (
      <Alert tone="info" className="mb-4" title="Demande déjà enregistrée">
        Ce formulaire avait déjà été envoyé : voici la demande créée la première fois.
      </Alert>
    );
  }
  return (
    <Alert tone={notice.duplicateOf || notice.geocode === "introuvable" || notice.geocode === "erreur" ? "warning" : "success"} className="mb-4" title="Demande enregistrée">
      {notice.geocode ? <span className="block">{GEOCODE_NOTICES[notice.geocode]}</span> : null}
      {notice.duplicateOf ? (
        <span className="block">
          Ce contact a déjà une demande en cours
          {canSeeAll ? (
            <>
              {" : "}
              <Link href={`/leads/${notice.duplicateOf}`}>voir l&apos;autre demande</Link>
            </>
          ) : " : prévenez le propriétaire"}
          .
        </span>
      ) : null}
    </Alert>
  );
}
