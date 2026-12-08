import type { Metadata } from "next";
import Link from "next/link";
import { dayLabel } from "@/components/agenda/format";
import { ButtonLink } from "@/components/ui/button";
import { IconPhone, IconPlus } from "@/components/ui/icons";
import { Card, PageHeader } from "@/components/ui/page";
import { getDb } from "@/db";
import type { AgendaItem } from "@/lib/agenda";
import { localDateKey } from "@/lib/agenda";
import { canManageCommissions, loadCommissions } from "@/lib/commissions";
import { getDashboardContext } from "@/lib/dashboard/context";
import { formatDate, formatEuros, formatTime } from "@/lib/dashboard/format";
import { TODAY_CALL_LIMIT, loadToday, todaySummary } from "@/lib/dashboard/today";
import { getSetting } from "@/lib/settings";

export const metadata: Metadata = { title: "Ma journée" };

/**
 * « Ma journée » : l'accueil des assistantes. Trois listes, dans l'ordre où on s'en occupe :
 * les demandes à appeler, les rappels promis, puis le reste de l'agenda du jour.
 */
export default async function TodayPage() {
  const ctx = await getDashboardContext();
  const db = getDb();
  const { fuseau } = await getSetting(db, "horaires");
  const now = new Date();
  const data = await loadToday(db, ctx.user, now, fuseau);
  const seesAll = ctx.permissions.includes("leads:view_all");
  const firstName = ctx.user.fullName?.trim().split(/\s+/)[0];
  const summary = todaySummary(data);
  // Gains de la personne (jamais pour le propriétaire, qui a son récapitulatif dans « Rémunérations »).
  const gains = canManageCommissions(ctx.user) ? null : await loadCommissions(db, ctx.user);
  const myGains = gains?.active ? gains.people[0]?.totals : undefined;

  return (
    <div className="page-container">
      <PageHeader
        title={firstName ? `Bonjour ${firstName}` : "Bonjour"}
        description={`Nous sommes le ${formatDate(now, "long")}. ${summary ?? "Rien ne vous attend pour l'instant."}`}
        actions={
          ctx.permissions.includes("leads:create") ? (
            <ButtonLink href="/leads/nouvelle">
              <IconPlus />
              Nouvelle demande
            </ButtonLink>
          ) : null
        }
      />

      <div className="grid items-start gap-4 lg:grid-cols-[3fr_2fr]">
        <Card
          title="À appeler"
          description={seesAll ? "Les demandes que personne n'a encore rappelées, la plus récente en premier." : "Vos demandes pas encore rappelées, la plus récente en premier."}
        >
          {data.toCall.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Personne à appeler pour l&apos;instant. Dès qu&apos;un client fait une demande, elle arrive ici{seesAll ? "" : " et vous recevez une alerte"}.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {data.toCall.map((lead) => (
                <li key={lead.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0 sm:flex-nowrap">
                  <div className="min-w-0 sm:flex-1">
                    <p className="font-semibold break-words">
                      <Link href={`/leads/${lead.id}`} className="text-foreground no-underline hover:underline">
                        {lead.firstName}
                      </Link>
                    </p>
                    <p className="text-sm text-muted-foreground">{[lead.service, lead.city, `reçue ${lead.age}`].filter(Boolean).join(" · ")}</p>
                  </div>
                  {lead.withScript ? (
                    <ButtonLink href={lead.href} variant="primary" size="sm" className="shrink-0">
                      <IconPhone className="size-4" />
                      Appeler
                    </ButtonLink>
                  ) : (
                    <ButtonLink href={lead.href} size="sm" className="shrink-0">
                      Ouvrir la fiche
                    </ButtonLink>
                  )}
                </li>
              ))}
            </ul>
          )}
          {data.toCallTotal > TODAY_CALL_LIMIT ? (
            <p className="mt-3 text-sm text-muted-foreground">
              Les {TODAY_CALL_LIMIT} plus récentes sur {data.toCallTotal}. Les autres sont dans le <Link href="/pipeline">pipeline</Link>.
            </p>
          ) : null}
        </Card>

        <div className="grid gap-4">
          <Card title="Rappels à passer" description="Les rappels notés à votre nom, pour aujourd'hui ou restés en retard.">
            {data.callbacks.length === 0 ? (
              <p className="text-sm text-muted-foreground">Aucun rappel. Une personne ne répond pas ? Notez un rappel dans l&apos;agenda, il reviendra ici le jour venu.</p>
            ) : (
              <ul className="divide-y divide-border">
                {data.callbacks.map((item) => (
                  <li key={item.key} className="py-2.5 first:pt-0 last:pb-0">
                    <Entry item={item} when={item.isToday ? formatTime(item.startsAt) : `${dayLabel(localDateKey(item.startsAt, fuseau))}, ${formatTime(item.startsAt)}`} late={item.overdue} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card
            title="Aujourd'hui dans l'agenda"
            actions={
              <Link href="/agenda" className="text-sm">
                Voir la semaine
              </Link>
            }
          >
            {data.agenda.length === 0 ? (
              <p className="text-sm text-muted-foreground">Rien d&apos;autre de noté à votre nom aujourd&apos;hui.</p>
            ) : (
              <ul className="divide-y divide-border">
                {data.agenda.map((item) => (
                  <li key={item.key} className="py-2.5 first:pt-0 last:pb-0">
                    <Entry item={item} when={`${formatTime(item.startsAt)} – ${formatTime(item.endsAt)}`} />
                  </li>
                ))}
              </ul>
            )}
            {data.tomorrowCount > 0 ? (
              <p className="mt-3 border-t border-border pt-3 text-sm text-muted-foreground">
                Demain : {data.tomorrowCount} {data.tomorrowCount > 1 ? "créneaux notés" : "créneau noté"}.
              </p>
            ) : null}
          </Card>

          {myGains ? (
            <Card
              title="Mes gains"
              actions={
                <Link href="/gains" className="text-sm">
                  Voir le détail
                </Link>
              }
            >
              <dl className="grid grid-cols-2 gap-4">
                <div className="stat">
                  <dt className="stat-label">À recevoir</dt>
                  <dd className="stat-value">{formatEuros(myGains.dueCents)}</dd>
                </div>
                <div className="stat">
                  <dt className="stat-label">À venir</dt>
                  <dd className="stat-value">{formatEuros(myGains.pendingCents)}</dd>
                </div>
              </dl>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Entry({ item, when, late = false }: { item: AgendaItem; when: string; late?: boolean }) {
  const done = item.status === "fait" || item.status === "termine";
  const body = (
    <>
      <span className="block font-semibold break-words">{item.firstName ? `${item.title} · ${item.firstName}` : item.title}</span>
      <span className="block text-sm text-muted-foreground">
        <span className="tabular-nums">{when}</span>
        {[item.kind === "appel" || item.kindLabel === item.title ? null : item.kindLabel, item.place].filter(Boolean).map((part) => ` · ${part}`)}
        {late ? <span className="text-danger"> · en retard</span> : null}
        {done ? " · fait" : ""}
      </span>
    </>
  );
  const href = item.kind === "appel" && item.leadHref ? item.leadHref : item.href;
  return href ? (
    <Link href={href} className={`block text-foreground no-underline hover:underline ${done ? "opacity-60" : ""}`}>
      {body}
    </Link>
  ) : (
    <div className={done ? "opacity-60" : ""}>{body}</div>
  );
}
