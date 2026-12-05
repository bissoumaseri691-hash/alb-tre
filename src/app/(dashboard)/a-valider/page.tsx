import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { ApprovalActions } from "@/components/approvals/approval-actions";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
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
        <QuotePreviewBox quote={item.quote} />
      ) : item.ad ? (
        <AdPreviewBox ad={item.ad} />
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
          message={
            item.message
              ? { subject: item.message.subject, content: item.message.content, channel: item.message.channel }
              : item.ad?.kind === "variantes"
                ? { subject: null, content: item.ad.editableText, channel: "pub" }
                : null
          }
        />
      )}
    </Card>
  );
}

/** Proposition de l'agent 4 : rien n'est appliqué avant la décision ; ensuite, suite chez Meta (phase 4d) ou à la main. */
function AdPreviewBox({ ad }: { ad: NonNullable<ApprovalCard["ad"]> }) {
  if (ad.kind === "couper") {
    return (
      <div className="mb-4 rounded-card border border-border bg-muted/50 p-3 text-sm">
        <p className="mb-2 font-semibold">
          {ad.adName}
          {ad.campaignName ? <span className="font-normal text-muted-foreground"> · {ad.campaignName}</span> : null}
        </p>
        <p>
          {`${capitalizeFirst(ad.period)} : ${ad.spend} dépensés, ${ad.crmLeads} demande(s), ${ad.quoted} devis validé(s), ${ad.signed} signé(s).`}
        </p>
        <p>{`Coût par devis validé : ${ad.costPerQuote} (seuil : ${ad.threshold}).`}</p>
        <p className="mt-2 text-xs text-muted-foreground">
          Après validation : mise en pause chez Meta si l&apos;écriture est autorisée (Réglages &gt; Publicité), sinon à faire dans le
          Gestionnaire de publicités. Suite visible sur l&apos;écran Publicité.
        </p>
      </div>
    );
  }
  return (
    <div className="mb-4 rounded-card border border-border bg-muted/50 p-3 text-sm">
      <p className="mb-2 text-xs text-muted-foreground">{`Inspirées de « ${ad.sourceAdName} », la pub la plus rentable ${ad.period}. Aucun prix, aucune promesse invérifiable (contrôlé par le code).`}</p>
      <ol className="flex list-decimal flex-col gap-3 pl-5">
        {ad.variants.map((v, i) => (
          <li key={i}>
            <p className="font-semibold">{v.titre}</p>
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{v.texte}</p>
            {v.description ? <p className="text-xs text-muted-foreground">{v.description}</p> : null}
          </li>
        ))}
      </ol>
      <p className="mt-2 text-xs text-muted-foreground">
        Après validation : une pub EN PAUSE par variante (même image, même lien, même formulaire que la pub source) si l&apos;écriture
        chez Meta est autorisée ; vous l&apos;activez ensuite d&apos;un clic sur l&apos;écran Publicité. En modifiant, gardez la forme
        « Variante N / Titre : / Texte : / Description : ».
      </p>
      <p className="mt-2 text-xs text-muted-foreground">
        {ad.reusablePhotoJobs > 0
          ? `Visuels : ${ad.reusablePhotoJobs} intervention(s) avec photos avant/après et accord du client, à choisir dans Interventions.`
          : "Visuels : aucune photo avant/après avec l'accord du client pour l'instant (aucune image inventée)."}
      </p>
    </div>
  );
}

function capitalizeFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Pré-devis : chiffres du moteur ; il se valide sur sa page (lignes, écart, numéro), pas par les boutons génériques. */
function QuotePreviewBox({ quote }: { quote: NonNullable<ApprovalCard["quote"]> }) {
  return (
    <div className="mb-1 rounded-card border border-border bg-muted/50 p-3 text-sm">
      <p className="mb-2 flex flex-wrap gap-2">
        {quote.needsVisit ? <Badge tone="warning">Visite nécessaire</Badge> : <Badge tone="info">{quote.total}</Badge>}
        {quote.belowCost ? <Badge tone="danger">Sous le coût</Badge> : null}
        {quote.written ? null : <Badge tone="neutral">Texte à rédiger</Badge>}
      </p>
      {quote.workTime ? <p className="text-muted-foreground">Temps de travail : {quote.workTime}</p> : null}
      <Link href={`/devis/${quote.quoteId}`} className={buttonClasses({ variant: "primary" }, "mt-3")}>
        Ouvrir : valider, modifier ou refuser
      </Link>
    </div>
  );
}
