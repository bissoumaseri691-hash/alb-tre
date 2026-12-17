/**
 * « Mode appel » d'une demande : le script pas à pas, le prix calculé par la grille, les créneaux
 * de l'agenda, les objections et le compte rendu, sur un seul écran (demande du dirigeant,
 * 8 décembre 2026, pour les assistantes à distance). Mêmes droits que la fiche de la demande.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { createAppointmentAction } from "@/app/(dashboard)/agenda/actions";
import { AppointmentFields } from "@/components/agenda/appointment-fields";
import { CallOutcomeNote, CallStepper, CopyButton, type CallStepView } from "@/components/lead/call-stepper";
import { StatusFields } from "@/components/lead/status-fields";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, LeadStatusBadge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { IconPhone } from "@/components/ui/icons";
import { Card, PageHeader } from "@/components/ui/page";
import { CALL_MESSAGES, CALL_OBJECTIONS, CALL_REMINDERS, CALL_SCRIPT, CALL_STEPS, fillScript, type CallStepId } from "@/content/call-script";
import { getDb } from "@/db";
import { APPOINTMENT_KIND_LABELS } from "@/lib/agenda";
import { callVars, loadCallSheet, spokenSlot, type CallSheet } from "@/lib/dashboard/call-sheet";
import { requireLeadAccess } from "@/lib/dashboard/context";
import { formatDate, formatPhone, formatRelativeTime, formatTime, leadSourceLabel, serviceLabel } from "@/lib/dashboard/format";
import { loadLeadView, type LeadView } from "@/lib/dashboard/lead";
import { CALL_BLOCKED_LABELS } from "@/lib/dashboard/lead-model";
import { describeWindowDetails, isWindowService } from "@/lib/domain";
import { readWindowDetails } from "@/lib/domain/window-details";
import { addNoteAction, changeStatusAction } from "../actions";

export const metadata: Metadata = { title: "Mode appel" };

type Props = { params: Promise<{ id: string }> };

/** Délai conseillé pour rappeler une demande (repère affiché en haut de l'écran). */
const CALLBACK_TARGET_MS = 60 * 60 * 1000;

export default async function CallPage({ params }: Props) {
  const { id } = await params;
  const { user } = await requireLeadAccess(id);
  const db = getDb();
  const view = await loadLeadView(db, user, id);
  if (!view) notFound();
  // Le script est écrit pour le lavage de vitres : pour un autre service, retour à la fiche.
  if (!isWindowService(view.lead.service)) redirect(`/leads/${view.lead.id}`);
  const now = new Date();
  const sheet = await loadCallSheet(db, user, view, now);
  const { lead, contact } = view;
  const leadHref = `/leads/${lead.id}`;
  const fullName = contact.anonymizedAt ? "Contact anonymisé" : [contact.firstName, contact.lastName].filter(Boolean).join(" ") || "Sans nom";

  // Prochain rendez-vous déjà noté pour cette demande : repris dans la conclusion et les messages.
  const upcoming = view.appointments.filter((a) => a.status === "prevu" && a.startsAt > now).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0] ?? null;
  const appointmentText = upcoming ? `le ${formatDate(upcoming.startsAt, "long")} à ${formatTime(upcoming.startsAt)}` : null;
  const vars = callVars(sheet.facts, sheet.price, sheet.suggested, appointmentText);
  const say = (template: string) => fillScript(template, vars);

  const contents: Record<CallStepId, ReactNode> = {
    accroche: <OpeningStep say={say} />,
    vitres: <WindowsStep say={say} view={view} leadHref={leadHref} />,
    prix: <PriceStep say={say} sheet={sheet} view={view} leadHref={leadHref} />,
    creneau: <SlotStep say={say} sheet={sheet} view={view} />,
    cloture: <ClosingStep say={say} sheet={sheet} view={view} appointmentText={appointmentText} />,
  };
  const steps: CallStepView[] = CALL_STEPS.map((s) => ({ ...s, content: contents[s.id] }));
  const waited = now.getTime() - lead.receivedAt.getTime();

  return (
    <div className="page-container">
      <PageHeader
        back={{ href: leadHref, label: "Fiche de la demande" }}
        eyebrow={`Mode appel · ${leadSourceLabel(lead.source)} · reçue ${formatRelativeTime(lead.receivedAt, now)}`}
        title={fullName}
        description={[serviceLabel(lead.service), lead.city].filter(Boolean).join(" · ")}
        actions={<LeadStatusBadge status={lead.status} />}
      />

      {!view.call.allowed ? (
        <Alert tone="danger" title="Ne pas appeler">
          {CALL_BLOCKED_LABELS[view.call.reason]}{" "}
          <Link href={leadHref} className="underline underline-offset-4">
            Revenir à la fiche
          </Link>
        </Alert>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-4">
            {lead.status === "nouveau" ? (
              waited <= CALLBACK_TARGET_MS ? (
                <Alert tone="success" title="C'est le bon moment">
                  Demande reçue {formatRelativeTime(lead.receivedAt, now)} : la personne s&apos;en souvient encore.
                </Alert>
              ) : (
                <Alert tone="warning" title="Demande à rappeler sans attendre">
                  Reçue {formatRelativeTime(lead.receivedAt, now)}. Rappelez-lui en une phrase de quelle demande il s&apos;agit.
                </Alert>
              )
            ) : null}
            <CallStepper steps={steps} />
          </div>

          <aside className="flex min-w-0 flex-col gap-4">
            <Card title="Appeler">
              <a href={view.call.tel} className="btn btn-primary btn-lg btn-block">
                <IconPhone className="size-5" />
                {formatPhone(contact.phoneE164)}
              </a>
              <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                <dt className="text-muted-foreground">Client</dt>
                <dd className="font-medium">{fullName}</dd>
                {lead.city ? (
                  <>
                    <dt className="text-muted-foreground">Commune</dt>
                    <dd className="font-medium">{lead.city}</dd>
                  </>
                ) : null}
                {sheet.frequencyLabel ? (
                  <>
                    <dt className="text-muted-foreground">Rythme</dt>
                    <dd className="font-medium">{sheet.frequencyLabel}</dd>
                  </>
                ) : null}
                {sheet.price.kind === "prix" ? (
                  <>
                    <dt className="text-muted-foreground">Prix</dt>
                    <dd className="font-semibold">
                      {sheet.price.total}
                      {sheet.price.taxLabel ? ` ${sheet.price.taxLabel}` : ""}
                    </dd>
                  </>
                ) : null}
              </dl>
              {lead.customerMessage ? <p className="mt-3 border-t border-border pt-3 text-sm whitespace-pre-line">« {lead.customerMessage} »</p> : null}
            </Card>

            <Card title="Objections" description="Une réponse courte, dite calmement. Puis revenez à l'étape en cours.">
              <div className="flex flex-col gap-2">
                {CALL_OBJECTIONS.filter((o) => !o.needs || (vars[o.needs] ?? "") !== "").map((o) => (
                  <details key={o.question} className="call-details">
                    <summary>{say(o.question)}</summary>
                    <p className="call-say mt-2">{say(o.answer)}</p>
                  </details>
                ))}
              </div>
            </Card>

            <Card title="Messages à copier" description="À envoyer à la main, par SMS. Par WhatsApp seulement si la personne nous y a écrit en premier.">
              <div className="flex flex-col gap-2">
                {CALL_MESSAGES.map((m) => {
                  const text = say(m.text);
                  return (
                    <details key={m.id} className="call-details">
                      <summary>{m.title}</summary>
                      <p className="mt-1 text-xs text-muted-foreground">{m.when}</p>
                      <p className="mt-2 text-sm whitespace-pre-line">{text}</p>
                      <div className="mt-2">
                        <CopyButton text={text} label="Copier le message" />
                      </div>
                    </details>
                  );
                })}
              </div>
            </Card>

            <Card title="Repères">
              <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm">
                {CALL_REMINDERS.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </Card>
          </aside>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Blocs communs
// ---------------------------------------------------------------------------

/** Ce qu'on dit, en grand : la phrase à lire. */
function Say({ label = "À dire", children }: { label?: string; children: ReactNode }) {
  return (
    <div>
      <p className="call-label">{label}</p>
      <p className="call-say">{children}</p>
    </div>
  );
}

function Tips({ items }: { items: readonly string[] }) {
  return (
    <ul className="call-tips">
      {items.map((t) => (
        <li key={t}>{t}</li>
      ))}
    </ul>
  );
}

type SayFn = (template: string) => string;

// ---------------------------------------------------------------------------
// Étapes
// ---------------------------------------------------------------------------

function OpeningStep({ say }: { say: SayFn }) {
  const s = CALL_SCRIPT.accroche;
  return (
    <>
      <Say>{say(s.say)}</Say>
      <details className="call-details">
        <summary>Ce n&apos;est pas le bon moment</summary>
        <p className="call-say mt-2">{say(s.ifBusy)}</p>
      </details>
      <details className="call-details">
        <summary>Répondeur</summary>
        <p className="call-say mt-2">{say(s.voicemail)}</p>
        <p className="mt-2 text-sm text-muted-foreground">Puis envoyez le message « Pas de réponse » (colonne de droite) et notez l&apos;appel à la dernière étape.</p>
      </details>
      <Tips items={s.tips} />
    </>
  );
}

function WindowsStep({ say, view, leadHref }: { say: SayFn; view: LeadView; leadHref: string }) {
  const s = CALL_SCRIPT.vitres;
  const details = readWindowDetails(view.lead.options);
  const declared = details ? describeWindowDetails(details) : [];
  return (
    <>
      <Say>{say(s.intro)}</Say>
      <ol className="flex flex-col gap-3">
        {s.questions.map((q, i) => {
          const answers = declared.filter((d) => (q.fields as readonly string[]).includes(d.label));
          return (
            <li key={q.id} className="call-question">
              <p className="call-say">
                <span className="call-question-number" aria-hidden="true">
                  {i + 1}
                </span>
                {say(q.ask)}
              </p>
              <p className="mt-1.5 text-sm">
                <span className="text-muted-foreground">Sur la fiche : </span>
                {answers.length > 0 ? (
                  <span className="font-medium">{answers.map((a) => (a.label === "Lieu" || a.label === "Côtés" || a.label === "Hauteur" || a.label === "Dernier nettoyage" || a.label === "Fréquence" || a.label === "À prévoir aussi" ? a.value : `${a.label} : ${a.value}`)).join(" · ")}</span>
                ) : (
                  <span className="font-medium text-warning-strong">non précisé, à demander</span>
                )}
              </p>
            </li>
          );
        })}
      </ol>
      {!details && view.lead.quantity ? <p className="text-sm">Nombre de vitres indiqué : {view.lead.quantity} (sans détail par type).</p> : null}
      {view.lead.photos.length > 0 ? (
        <p className="text-sm">
          {view.lead.photos.length > 1 ? `${view.lead.photos.length} photos jointes` : "1 photo jointe"} à la demande :{" "}
          <Link href={leadHref} target="_blank" className="underline underline-offset-4">
            les voir sur la fiche
          </Link>
          .
        </p>
      ) : null}
      <p>
        <Link href={leadHref} target="_blank" className="btn btn-secondary btn-sm">
          Corriger la fiche (nouvel onglet)
        </Link>
      </p>
      <Tips items={s.tips} />
    </>
  );
}

function PriceStep({ say, sheet, view, leadHref }: { say: SayFn; sheet: CallSheet; view: LeadView; leadHref: string }) {
  const s = CALL_SCRIPT.prix;
  const { price } = sheet;
  const quote = view.latestQuote;
  return (
    <>
      {price.kind === "prix" ? (
        <>
          <div className="call-price">
            <div>
              <p className="call-label">Prix à annoncer</p>
              <p className="call-price-amount">
                {price.total}
                {price.taxLabel ? <span className="text-base font-medium"> {price.taxLabel}</span> : null}
              </p>
              <p className="text-sm text-muted-foreground">{price.vatFree ? "Sans TVA à ajouter." : "TVA comprise."} Calculé par la grille tarifaire.</p>
            </div>
            <ul className="flex flex-col gap-1 text-sm">
              {price.withoutOffer ? (
                <li>
                  Sans l&apos;offre de bienvenue : <span className="font-semibold">{price.withoutOffer}</span>
                </li>
              ) : null}
              {price.following ? (
                <li>
                  Passages suivants : <span className="font-semibold">{price.following}</span>
                </li>
              ) : null}
              {price.afterTaxCredit ? (
                <li>
                  Reste à charge après le crédit d&apos;impôt : <span className="font-semibold">{price.afterTaxCredit}</span> (à dire après le prix complet)
                </li>
              ) : null}
            </ul>
          </div>
          <Say>{say(s.say)}</Say>
          <details className="call-details">
            <summary>Détail du calcul</summary>
            <dl className="mt-2 flex flex-col gap-1 text-sm">
              {price.lines.map((l, i) => (
                <div key={`${l.label}-${i}`} className="flex justify-between gap-4">
                  <dt>{l.label}</dt>
                  <dd className="font-medium whitespace-nowrap">{l.amount}</dd>
                </div>
              ))}
            </dl>
          </details>
          {price.assumptions.length > 0 ? (
            <Alert tone="warning" title="À vérifier avant d'annoncer le prix">
              <ul className="list-disc pl-5">
                {price.assumptions.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </Alert>
          ) : null}
          {sheet.facts.formula ? (
            <details className="call-details">
              <summary>Proposer l&apos;entretien régulier : formule {sheet.facts.formula.name}</summary>
              <p className="call-say mt-2">{say(s.regular)}</p>
              <p className="mt-2 text-sm text-muted-foreground">Si la personne accepte : corrigez la fréquence sur la fiche, le devis reprendra la remise.</p>
            </details>
          ) : null}
          <details className="call-details">
            <summary>La personne hésite sur ses vitres : demander des photos</summary>
            <p className="call-say mt-2">{say(s.photos)}</p>
          </details>
        </>
      ) : price.kind === "visite" ? (
        <>
          <Alert tone="info" title="Pas de prix automatique : n'annoncez aucun montant">
            <ul className="list-disc pl-5">
              {price.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </Alert>
          <Say label="À dire : photos">{say(s.photos)}</Say>
          <Say label="Ou : visite sur place">{say(s.visit)}</Say>
        </>
      ) : (
        <>
          <Alert tone="info" title="Cette prestation n'a pas de prix automatique">
            N&apos;annoncez aucun montant : le dirigeant établit le devis.
          </Alert>
          <Say label="À dire : photos">{say(s.photos)}</Say>
        </>
      )}
      {quote && quote.number && quote.totalTtc ? (
        <p className="text-sm">
          Un devis a déjà été établi pour cette demande ({quote.number}, {quote.totalTtc}) :{" "}
          <Link href={`${leadHref}#devis`} target="_blank" className="underline underline-offset-4">
            c&apos;est lui qui fait foi
          </Link>
          .
        </p>
      ) : null}
      <Tips items={s.tips} />
    </>
  );
}

function SlotStep({ say, sheet, view }: { say: SayFn; sheet: CallSheet; view: LeadView }) {
  const s = CALL_SCRIPT.creneau;
  const days = [...new Set(sheet.slots.map((slot) => slot.date))];
  const first = sheet.suggested[0] ?? null;
  const firstName = view.contact.firstName?.trim();
  const planned = view.appointments.filter((a) => a.status === "prevu");
  return (
    <>
      <Say>{say(s.say)}</Say>
      {sheet.suggested.length > 0 ? (
        <p className="text-sm">
          Créneaux conseillés : <span className="font-semibold">{sheet.suggested.map(spokenSlot).join(" · ")}</span>
        </p>
      ) : (
        <Alert tone="warning" title="Aucune demi-journée libre dans les 7 prochains jours">
          Proposez un rappel, ou regardez l&apos;agenda complet.
        </Alert>
      )}
      {view.canBook ? (
        <div className="overflow-x-auto">
          <table className="call-slots">
            <caption className="sr-only">Demi-journées des prochains jours</caption>
            <thead>
              <tr>
                <th scope="col">Jour</th>
                <th scope="col">Matin</th>
                <th scope="col">Après-midi</th>
              </tr>
            </thead>
            <tbody>
              {days.map((date) => {
                const ofDay = sheet.slots.filter((slot) => slot.date === date);
                return (
                  <tr key={date}>
                    <th scope="row">
                      {ofDay[0].dayLabel}
                      {ofDay[0].sameArea ? <Badge tone="success" className="ml-2">Tournée dans le secteur</Badge> : null}
                    </th>
                    {(["matin", "apres_midi"] as const).map((half) => {
                      const slot = ofDay.find((o) => o.half === half);
                      return (
                        <td key={half}>
                          {slot ? slot.busy === 0 ? <Badge tone="success">Libre</Badge> : <Badge tone="warning">{slot.busy} déjà noté{slot.busy > 1 ? "s" : ""}</Badge> : null}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="text-sm">
        <Link href="/agenda" target="_blank" className="underline underline-offset-4">
          Ouvrir l&apos;agenda complet (nouvel onglet)
        </Link>
      </p>
      {planned.length > 0 ? (
        <div>
          <p className="call-label">Déjà noté pour cette demande</p>
          <ul className="flex flex-col gap-1 text-sm">
            {planned.map((a) => (
              <li key={a.id}>
                <span className="font-semibold">
                  {formatDate(a.startsAt)}, {formatTime(a.startsAt)}–{formatTime(a.endsAt)}
                </span>{" "}
                · {APPOINTMENT_KIND_LABELS[a.kind]} · {a.assigneeName}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.canBook ? (
        <div className="call-form">
          <p className="call-label">Noter le rendez-vous</p>
          <ActionForm action={createAppointmentAction} submitLabel="Enregistrer dans l'agenda">
            <AppointmentFields
              idPrefix="rdv-appel"
              leadId={view.lead.id}
              team={view.team}
              defaults={{
                kind: "rendez_vous",
                title: firstName ? `Lavage de vitres, ${firstName}` : "Lavage de vitres",
                date: first?.date ?? view.booking.date,
                start: first?.start ?? "09:00",
                end: first ? (first.half === "matin" ? "11:00" : "16:00") : "11:00",
                assigneeId: view.booking.assigneeId,
                place: view.lead.city ?? "",
                notes: "",
              }}
            />
          </ActionForm>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Vous ne pouvez pas noter de rendez-vous pour cette demande.</p>
      )}
      <Tips items={s.tips} />
    </>
  );
}

function ClosingStep({ say, sheet, view, appointmentText }: { say: SayFn; sheet: CallSheet; view: LeadView; appointmentText: string | null }) {
  const s = CALL_SCRIPT.cloture;
  const priced = sheet.price.kind === "prix" ? `${sheet.price.total}${sheet.price.taxLabel ? ` ${sheet.price.taxLabel}` : ""}` : null;
  const announced = priced ? `Prix annoncé : ${priced}. ` : "";
  const outcomes = [
    { id: "rdv", label: "Rendez-vous pris", note: `Appel : rendez-vous pris${appointmentText ? ` (${appointmentText})` : ""}. ${announced}` },
    { id: "photos", label: "Photos demandées", note: "Appel : prix non annoncé, photos demandées. " },
    { id: "reflechit", label: "Réfléchit", note: `Appel : la personne réfléchit. ${announced}À rappeler le ` },
    { id: "rappel", label: "À rappeler", note: "Appel : pas le bon moment. À rappeler le " },
    { id: "sans_reponse", label: "Pas de réponse", note: "Appel sans réponse, message laissé. " },
    { id: "refus", label: "Pas intéressé", note: "Appel : pas intéressé. Raison : " },
  ];
  return (
    <>
      <Say>{say(s.say)}</Say>
      {view.canEdit ? (
        <div className="call-form">
          <p className="call-label">Résultat de l&apos;appel</p>
          <ActionForm action={addNoteAction} submitLabel="Enregistrer la note d'appel">
            <input type="hidden" name="leadId" value={view.lead.id} />
            <CallOutcomeNote outcomes={outcomes} />
          </ActionForm>
        </div>
      ) : null}
      {view.targets.length > 0 ? (
        <details className="call-details">
          <summary>Changer le statut de la demande</summary>
          <div className="mt-3">
            <ActionForm action={changeStatusAction} submitLabel="Changer le statut" submitVariant="secondary">
              <input type="hidden" name="leadId" value={view.lead.id} />
              <StatusFields targets={view.targets} />
            </ActionForm>
          </div>
        </details>
      ) : null}
      <Tips items={s.tips} />
    </>
  );
}
