/**
 * Carte « Devis » de la fiche d'une demande : dernier pré-devis du moteur (montants, alertes,
 * hypothèses) et textes rédigés par l'IA. Lecture seule : la validation ligne par ligne se fera
 * sur la page de validation du devis.
 */
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/page";
import { formatDateTime } from "@/lib/dashboard/format";
import type { QuoteView } from "@/lib/dashboard/quote-view";

export function QuoteCard({ quote, count, canDecide = false }: { quote: QuoteView | null; count: number; canDecide?: boolean }) {
  if (!quote) {
    return (
      <Card id="devis" title="Devis">
        <p className="text-sm text-muted-foreground">
          Aucun devis pour cette demande. Le pré-devis est calculé automatiquement quand une demande de vitres devient « Qualifié ».
        </p>
      </Card>
    );
  }
  return (
    <Card
      id="devis"
      title={quote.number ? `Devis ${quote.number}` : `Devis — version ${quote.version}`}
      description={`Pré-devis calculé le ${formatDateTime(quote.createdAt)}${count > 1 ? ` · ${count} versions` : ""}. Montants du moteur de prix, jamais de l'IA${quote.modified ? " ; modifié à la validation" : ""}.`}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={quote.status === "a_valider" ? "warning" : quote.status === "valide" ? "success" : "neutral"}>{quote.statusLabel}</Badge>
          {quote.number ? (
            <a href={`/devis/${quote.id}/pdf`} className="text-sm font-semibold underline underline-offset-4" target="_blank" rel="noopener">
              PDF
            </a>
          ) : null}
          {quote.hasContract ? (
            <a href={`/devis/${quote.id}/contrat`} className="text-sm font-semibold underline underline-offset-4" target="_blank" rel="noopener">
              Contrat (PDF)
            </a>
          ) : null}
          {canDecide ? (
            <Link href={`/devis/${quote.id}`} className="text-sm font-semibold underline underline-offset-4">
              {quote.status === "a_valider" ? "Valider ou modifier" : "Ouvrir"}
            </Link>
          ) : null}
        </div>
      }
    >
      <div className="flex flex-col gap-4 text-sm">
        {quote.needsVisit ? (
          <div className="rounded-card border border-warning bg-warning-soft px-3 py-2">
            <p className="font-semibold">Visite nécessaire : aucun montant n&apos;est proposé au client.</p>
            {quote.visitReasons.length > 0 ? (
              <ul className="mt-1 list-disc pl-5">
                {quote.visitReasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3">
            <table className="w-full">
              <tbody>
                {quote.lines.map((l, i) => (
                  <tr key={`${l.label}-${i}`} className="border-b border-border align-top">
                    <td className="py-1.5 pr-3">
                      {l.label}
                      {l.detail ? <span className="block text-xs text-muted-foreground">{l.detail}</span> : null}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{l.amount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <dl className="space-y-1">
              <div className="flex justify-between font-semibold">
                <dt>Total HT</dt>
                <dd className="tabular-nums">{quote.totalHt}</dd>
              </div>
              {quote.vat ? (
                <div className="flex justify-between">
                  <dt>{quote.vat.label}</dt>
                  <dd className="tabular-nums">{quote.vat.amount}</dd>
                </div>
              ) : null}
              <div className="flex justify-between font-semibold">
                <dt>Total TTC</dt>
                <dd className="tabular-nums">{quote.totalTtc}</dd>
              </div>
              {quote.afterTaxCredit ? (
                <div className="flex justify-between text-success-strong">
                  <dt>Après crédit d&apos;impôt</dt>
                  <dd className="tabular-nums">{quote.afterTaxCredit}</dd>
                </div>
              ) : null}
            </dl>
            {quote.vatMention ? <p className="text-xs text-muted-foreground">{quote.vatMention}</p> : null}
            {quote.followingPassages ? <p className="text-xs">{quote.followingPassages}</p> : null}
            {quote.workTime ? <p>Temps de travail : {quote.workTime}</p> : null}
            {quote.belowCost ? (
              <p className="rounded-card border border-danger bg-danger-soft px-3 py-2 text-danger-strong">
                Sous le coût : le prix ramené au temps de travail passe sous le plancher horaire (Réglages &gt; Grille tarifaire).
              </p>
            ) : null}
          </div>
        )}

        {quote.assumptions.length > 0 ? (
          <div>
            <p className="font-semibold">À vérifier avant de valider</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
              {quote.assumptions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <QuoteText title="Descriptif (rédigé par l'IA)" text={quote.description} />
          <QuoteText title="Message au client (rédigé par l'IA)" text={quote.coverMessage} />
        </div>
      </div>
    </Card>
  );
}

function QuoteText({ title, text }: { title: string; text: string | null }) {
  return (
    <div className="rounded-card border border-border bg-muted/40 p-3">
      <p className="mb-1 text-xs font-semibold text-muted-foreground">{title}</p>
      {text ? (
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>
      ) : (
        <p className="text-muted-foreground">Pas de texte : à rédiger à la validation.</p>
      )}
    </div>
  );
}
