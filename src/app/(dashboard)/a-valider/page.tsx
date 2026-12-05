import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { ApprovalActions } from "@/components/approvals/approval-actions";
import { Badge } from "@/components/ui/badge";
import { IconInbox } from "@/components/ui/icons";
import { Card, EmptyState, PageHeader } from "@/components/ui/page";
import { loadApprovalsPage, type ApprovalCard } from "@/lib/dashboard/approvals";
import { requirePermission } from "@/lib/dashboard/context";
import { formatDateTime, formatRelativeTime } from "@/lib/dashboard/format";
import { decideApprovalAction } from "./actions";

export const metadata: Metadata = { title: "À valider" };

export default async function ApprovalsPage() {
  await requirePermission("approvals:decide");
  const { pending, history } = await loadApprovalsPage(getDb());
  const now = new Date();

  return (
    <div className="page-container" data-size="narrow">
      <PageHeader
        title="À valider"
        description="Tout ce qui attend votre décision avant de partir vers un client. Rien ne part sans vous, sauf les modèles que vous avez pré-approuvés."
      />

      {pending.length === 0 ? (
        <EmptyState icon={<IconInbox />} title="Rien à valider" description="Les messages, devis et publicités à valider apparaîtront ici." />
      ) : (
        <ul className="flex flex-col gap-4">
          {pending.map((item) => (
            <li key={item.id}>
              <PendingCard item={item} now={now} />
            </li>
          ))}
        </ul>
      )}

      {history.length > 0 ? (
        <section className="mt-10" aria-labelledby="historique">
          <h2 id="historique" className="mb-3 text-lg font-semibold">
            Décisions récentes
          </h2>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Élément</th>
                  <th>Décision</th>
                  <th>Date</th>
                  <th>Commentaire</th>
                </tr>
              </thead>
              <tbody>
                {history.map((item) => (
                  <tr key={item.id}>
                    <td data-primary="true">
                      {item.typeLabel} · {item.summary}
                    </td>
                    <td>
                      <span className="data-table-label">Décision</span>
                      <Badge tone={item.status === "refuse" ? "danger" : item.status === "annule" ? "neutral" : "success"}>{item.statusLabel}</Badge>
                    </td>
                    <td>
                      <span className="data-table-label">Date</span>
                      {formatDateTime(item.decidedAt)}
                    </td>
                    <td data-empty={!item.comment || undefined}>
                      <span className="data-table-label">Commentaire</span>
                      {item.comment}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function PendingCard({ item, now }: { item: ApprovalCard; now: Date }) {
  return (
    <Card
      title={item.summary}
      description={
        <>
          {item.typeLabel} · proposé {formatRelativeTime(item.createdAt, now)}
          {item.lead ? (
            <>
              {" · "}
              <Link href={`/leads/${item.lead.id}`}>
                {item.lead.name} ({item.lead.service})
              </Link>
            </>
          ) : null}
        </>
      }
    >
      {item.quote ? (
        <QuotePreviewBox quote={item.quote} leadId={item.lead?.id ?? null} />
      ) : item.message ? (
        <div className="mb-4 rounded-card border border-border bg-muted/50 p-3 text-sm">
          <p className="mb-2 flex flex-wrap gap-2 text-xs text-muted-foreground">
            <Badge tone="info">{item.message.channelLabel}</Badge>
            <span>{item.message.templateLabel}</span>
            {item.message.recipientMasked ? <span>· à {item.message.recipientMasked}</span> : null}
          </p>
          {item.message.subject ? <p className="mb-1 font-semibold">{item.message.subject}</p> : null}
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{item.message.content}</p>
        </div>
      ) : (
        <p className="mb-4 text-sm text-muted-foreground">Aperçu indisponible pour ce type d&apos;élément.</p>
      )}
      {item.quote ? null : (
        <ApprovalActions
          approvalId={item.id}
          action={decideApprovalAction}
          message={item.message ? { subject: item.message.subject, content: item.message.content, channel: item.message.channel } : null}
        />
      )}
    </Card>
  );
}

/** Pré-devis : chiffres du moteur ; il se valide depuis la fiche (lignes, écart, numéro), pas par les boutons génériques. */
function QuotePreviewBox({ quote, leadId }: { quote: NonNullable<ApprovalCard["quote"]>; leadId: string | null }) {
  return (
    <div className="mb-1 rounded-card border border-border bg-muted/50 p-3 text-sm">
      <p className="mb-2 flex flex-wrap gap-2">
        {quote.needsVisit ? <Badge tone="warning">Visite nécessaire</Badge> : <Badge tone="info">{quote.total}</Badge>}
        {quote.belowCost ? <Badge tone="danger">Sous le coût</Badge> : null}
        {quote.written ? null : <Badge tone="neutral">Texte à rédiger</Badge>}
      </p>
      {quote.workTime ? <p className="text-muted-foreground">Temps de travail : {quote.workTime}</p> : null}
      <p className="mt-2 text-muted-foreground">
        La validation du devis (lignes, écart, numéro, PDF) se fera depuis sa page, en cours de construction.
      </p>
      {leadId ? (
        <Link href={`/leads/${leadId}#devis`} className="mt-2 inline-block font-semibold underline underline-offset-4">
          Voir le pré-devis sur la fiche
        </Link>
      ) : null}
    </div>
  );
}
