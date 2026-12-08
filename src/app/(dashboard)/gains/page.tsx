import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/ui/action-form";
import { Card, PageHeader } from "@/components/ui/page";
import { getDb } from "@/db";
import { canManageCommissions, loadCommissions, type CommissionRules, type PersonCommissions } from "@/lib/commissions";
import { getDashboardContext } from "@/lib/dashboard/context";
import { formatDate, formatEuros, serviceLabel } from "@/lib/dashboard/format";
import { formatPercent } from "@/lib/pricing";
import { markPaidAction } from "./actions";

export const metadata: Metadata = { title: "Gains" };

/** « 10 % du prix de la prestation, 13 % à partir de 200 € » */
function ruleSentence(rules: CommissionRules): string {
  const base = `${formatPercent(rules.tauxBp)} du prix hors taxes de la prestation`;
  return rules.tauxGrosChantierBp === rules.tauxBp ? base : `${base}, ${formatPercent(rules.tauxGrosChantierBp)} à partir de ${formatEuros(rules.seuilGrosChantierCents, { hideZeroCents: true })}`;
}

/**
 * Rémunération au pourcentage. Une assistante voit ses sommes : à venir (prestations planifiées),
 * à recevoir (prestations effectuées), déjà payées. Le propriétaire voit celles de chacune et
 * note les paiements. Les montants viennent de `lib/commissions`, jamais de cet écran.
 */
export default async function GainsPage() {
  const ctx = await getDashboardContext();
  const manages = canManageCommissions(ctx.user);
  const data = await loadCommissions(getDb(), ctx.user);
  const rule = ruleSentence(data.rules);

  return (
    <div className="page-container">
      <PageHeader
        title={manages ? "Rémunération des assistantes" : "Mes gains"}
        description={
          !data.active
            ? manages
              ? "La rémunération au pourcentage n'est pas activée."
              : "La rémunération au pourcentage n'est pas encore activée sur votre compte."
            : manages
              ? `${rule.charAt(0).toUpperCase()}${rule.slice(1)}, pour l'assistante qui suit la demande. Une seule fois par demande, à la première prestation effectuée.`
              : `Vous touchez ${rule}, pour chaque demande que vous suivez. La somme est acquise quand la première prestation est effectuée chez le client.`
        }
        actions={
          manages ? (
            <Link href="/reglages?onglet=utilisateurs" className="btn btn-secondary">
              Modifier les taux
            </Link>
          ) : null
        }
      />

      {data.people.length === 0 ? (
        <p className="text-sm text-muted-foreground">{manages ? "Aucun compte employé actif pour l'instant." : "Rien à afficher pour l'instant."}</p>
      ) : (
        <div className="flex flex-col gap-4">
          {data.people.map((person) => (
            <PersonCard key={person.userId} person={person} manages={manages} />
          ))}
        </div>
      )}
    </div>
  );
}

function PersonCard({ person, manages }: { person: PersonCommissions; manages: boolean }) {
  const { totals } = person;
  return (
    <Card title={manages ? person.name : undefined}>
      <dl className="grid gap-4 sm:grid-cols-3">
        <div className="stat">
          <dt className="stat-label">À recevoir</dt>
          <dd className="stat-value">{formatEuros(totals.dueCents)}</dd>
          <dd className="stat-hint">Prestations effectuées, pas encore payées.</dd>
        </div>
        <div className="stat">
          <dt className="stat-label">À venir</dt>
          <dd className="stat-value">{formatEuros(totals.pendingCents)}</dd>
          <dd className="stat-hint">Prestations planifiées. Acquis une fois la prestation effectuée.</dd>
        </div>
        <div className="stat">
          <dt className="stat-label">Déjà payé</dt>
          <dd className="stat-value">{formatEuros(totals.paidCents)}</dd>
        </div>
      </dl>

      {manages && totals.dueCents > 0 ? (
        <div className="mt-4 border-t border-border pt-4">
          <ActionForm action={markPaidAction} submitLabel={`Noter ${formatEuros(totals.dueCents)} comme payés`} submitVariant="secondary">
            <input type="hidden" name="userId" value={person.userId} />
          </ActionForm>
        </div>
      ) : null}

      {person.pending.length > 0 ? (
        <section className="mt-5">
          <h3 className="text-sm font-semibold">À venir</h3>
          <ul className="mt-1 divide-y divide-border">
            {person.pending.map((p) => (
              <Line
                key={p.jobId}
                title={[serviceLabel(p.service), p.city].filter(Boolean).join(" · ")}
                detail={`${p.scheduledAt ? `Prévue le ${formatDate(p.scheduledAt)}` : "Date à fixer"} · ${formatEuros(p.baseCents)} × ${formatPercent(p.rateBp)}`}
                amount={formatEuros(p.amountCents)}
                href={`/leads/${p.leadId}`}
              />
            ))}
          </ul>
        </section>
      ) : null}

      <section className="mt-5">
        <h3 className="text-sm font-semibold">Prestations effectuées</h3>
        {person.earned.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">Aucune pour l&apos;instant.</p>
        ) : (
          <ul className="mt-1 divide-y divide-border">
            {person.earned.map((e) => (
              <Line
                key={e.id}
                title={[serviceLabel(e.service), e.city].filter(Boolean).join(" · ")}
                detail={`Effectuée le ${formatDate(e.earnedAt)} · ${formatEuros(e.baseCents)} × ${formatPercent(e.rateBp)} · ${e.paidAt ? `payée le ${formatDate(e.paidAt)}` : "à recevoir"}`}
                amount={formatEuros(e.amountCents)}
                href={e.leadId ? `/leads/${e.leadId}` : null}
              />
            ))}
          </ul>
        )}
      </section>
    </Card>
  );
}

function Line({ title, detail, amount, href }: { title: string; detail: string; amount: string; href: string | null }) {
  return (
    <li className="flex items-baseline justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <p className="font-medium break-words">
          {href ? (
            <Link href={href} className="text-foreground no-underline hover:underline">
              {title}
            </Link>
          ) : (
            title
          )}
        </p>
        <p className="text-sm text-muted-foreground">{detail}</p>
      </div>
      <p className="shrink-0 font-semibold tabular-nums">{amount}</p>
    </li>
  );
}
