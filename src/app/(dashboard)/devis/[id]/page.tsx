import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { QuoteLinesEditor } from "@/components/admin/quote-lines-editor";
import { QuoteCard } from "@/components/lead/quote-card";
import { ActionForm } from "@/components/ui/action-form";
import { Alert } from "@/components/ui/feedback";
import { Card, PageHeader } from "@/components/ui/page";
import { getDb } from "@/db";
import { requirePermission } from "@/lib/dashboard/context";
import { formatDateTime } from "@/lib/dashboard/format";
import { loadQuotePage } from "@/lib/dashboard/quote-decision";
import { buttonClasses } from "@/components/ui/button";
import { MESSAGE_STATUS_LABELS } from "@/lib/dashboard/format";
import { modifyQuoteAction, refuseQuoteAction, sendQuoteAction, validateQuoteAction } from "./actions";

export const metadata: Metadata = { title: "Devis" };

type Props = { params: Promise<{ id: string }> };

/**
 * Validation d'un devis (propriétaire) : Valider, Modifier ligne par ligne, Refuser.
 * Rien ne part chez le client depuis cette page.
 */
export default async function QuotePage({ params }: Props) {
  await requirePermission("approvals:decide");
  const data = await loadQuotePage(getDb(), (await params).id);
  if (!data) notFound();
  const { quote, lead } = data;
  const pending = quote.status === "a_valider";

  return (
    <div className="page-container" data-size="narrow">
      <PageHeader
        title={data.number ? `Devis ${data.number}` : quote.needsVisit ? "Visite à proposer" : "Pré-devis à valider"}
        description={
          <>
            <Link href={`/leads/${lead.id}`} className="underline underline-offset-4">
              {lead.firstName ?? "Sans prénom"}
            </Link>
            {` · ${lead.service}${lead.city ? ` · ${lead.city}` : ""} · demande « ${lead.statusLabel} »`}
          </>
        }
      />

      {!pending ? (
        <Alert tone={quote.status === "valide" ? "success" : "info"} className="mb-4" title={`Devis ${quote.statusLabel.toLowerCase()}`}>
          {data.validatedAt ? `Le ${formatDateTime(data.validatedAt)}${data.validatedBy ? ` par ${data.validatedBy}` : ""}.` : null}
          {data.modificationReason ? ` Motif de la modification : ${data.modificationReason}` : null}
          {quote.status === "valide" ? " Prochaine étape : appeler le client, puis lui envoyer le devis (pendant ou après l'appel)." : null}
        </Alert>
      ) : null}

      <div className="flex flex-col gap-4">
        {data.send && (quote.status === "valide" || quote.status === "envoye") ? (
          <Card
            title="Envoyer au client"
            description="Par email, le PDF en pièce jointe. Rien ne part avant ce clic : il vaut validation de l'email."
            actions={
              <div className="flex flex-wrap gap-2">
                <a href={`/devis/${quote.id}/pdf`} className={buttonClasses({ variant: "secondary", size: "sm" })} target="_blank" rel="noopener">
                  Télécharger le PDF
                </a>
                {quote.hasContract ? (
                  <a href={`/devis/${quote.id}/contrat`} className={buttonClasses({ variant: "secondary", size: "sm" })} target="_blank" rel="noopener">
                    Contrat d&apos;entretien (PDF)
                  </a>
                ) : null}
              </div>
            }
          >
            <dl className="mb-4 grid gap-1 text-sm sm:grid-cols-[9rem_1fr]">
              <dt className="text-muted-foreground">À</dt>
              <dd>{data.send.recipientMasked ?? "Pas d'email pour ce client"}</dd>
              <dt className="text-muted-foreground">Pièce jointe</dt>
              <dd>{data.send.pdfFilename}</dd>
              <dt className="text-muted-foreground">Message</dt>
              <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{data.send.message}</dd>
              {data.send.last ? (
                <>
                  <dt className="text-muted-foreground">Dernier envoi</dt>
                  <dd>
                    {MESSAGE_STATUS_LABELS[data.send.last.status as keyof typeof MESSAGE_STATUS_LABELS] ?? data.send.last.status} le {formatDateTime(data.send.last.at)}
                    {data.send.last.detail ? ` (${data.send.last.detail})` : ""}
                  </dd>
                </>
              ) : null}
            </dl>
            {data.send.recipientMasked ? (
              <ActionForm action={sendQuoteAction} submitLabel={quote.status === "envoye" ? "Renvoyer au client" : "Envoyer au client"} submitVariant="primary">
                <input type="hidden" name="quoteId" value={quote.id} />
              </ActionForm>
            ) : null}
          </Card>
        ) : null}

        <QuoteCard quote={quote} count={1} />

        {pending ? (
          <>
            <Card
              title={quote.needsVisit ? "Valider : proposer une visite" : "Valider tel quel"}
              description={
                quote.needsVisit
                  ? "Aucun montant n'est proposé au client : la demande passe en « Devis validé » pour que vous l'appeliez et planifiiez la visite."
                  : "Le devis reçoit son numéro définitif et la demande passe en « Devis validé » : il reste à appeler le client. Rien n'est envoyé automatiquement."
              }
            >
              <ActionForm action={validateQuoteAction} submitLabel={quote.needsVisit ? "Valider la visite" : "Valider le devis"} submitVariant="primary">
                <input type="hidden" name="quoteId" value={quote.id} />
              </ActionForm>
            </Card>

            {!quote.needsVisit && data.computedHtCents !== null ? (
              <Card title="Modifier puis valider" description="Corrigez les montants ligne par ligne : les totaux sont recalculés. Au-delà de 10 % d'écart avec le montant calculé, le motif est obligatoire.">
                <ActionForm action={modifyQuoteAction} submitLabel="Valider avec ces montants">
                  <input type="hidden" name="quoteId" value={quote.id} />
                  <QuoteLinesEditor
                    lines={data.lines}
                    computedHtCents={data.computedHtCents}
                    vatRateBp={data.vatRateBp}
                    description={quote.description}
                    coverMessage={quote.coverMessage}
                  />
                </ActionForm>
              </Card>
            ) : null}

            <Card title="Refuser" description="Le pré-devis est écarté et la demande redevient « Qualifié ». Cochez « recalculer » si vous avez corrigé la fiche (nombre de vitres, étage…).">
              <ActionForm action={refuseQuoteAction} submitLabel="Refuser le pré-devis" submitVariant="danger">
                <input type="hidden" name="quoteId" value={quote.id} />
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-semibold">Motif (obligatoire)</span>
                  <textarea name="motif" className="control" rows={2} maxLength={2000} required minLength={3} placeholder="Ex. : nombre de vitres erroné, client à rappeler d'abord…" />
                </label>
                <label className="mt-2 flex items-center gap-2 text-sm">
                  <input type="checkbox" name="recalculer" className="size-4" />
                  Recalculer avec la fiche à jour
                </label>
              </ActionForm>
            </Card>
          </>
        ) : null}
      </div>
    </div>
  );
}
