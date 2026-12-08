import type { Metadata } from "next";
import Link from "next/link";
import { AppointmentFields } from "@/components/agenda/appointment-fields";
import { KIND_BORDER, dayLabel, defaultSlot, weekLabel } from "@/components/agenda/format";
import { ActionForm } from "@/components/ui/action-form";
import { PageHeader } from "@/components/ui/page";
import { getDb } from "@/db";
import { addDays, isDateKey, listAgenda, listTeam, localDateKey, mondayOf, weekRange, type AgendaItem } from "@/lib/agenda";
import { requirePermission } from "@/lib/dashboard/context";
import { formatTime } from "@/lib/dashboard/format";
import { getSetting } from "@/lib/settings";
import { createAppointmentAction } from "./actions";

export const metadata: Metadata = { title: "Agenda" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function agendaHref(p: { semaine: string; personne: string | null }): string {
  const q = new URLSearchParams({ semaine: p.semaine });
  if (p.personne) q.set("personne", p.personne);
  return `/agenda?${q.toString()}`;
}

/**
 * Agenda de l'équipe, semaine par semaine : rendez-vous notés (visites, rappels, rendez-vous,
 * absences) et interventions planifiées. Tout le monde voit tous les créneaux ; un créneau qui
 * chevauche est signalé à l'enregistrement.
 */
export default async function AgendaPage({ searchParams }: Props) {
  const user = await requirePermission("agenda:manage");
  const params = await searchParams;
  const db = getDb();
  const { fuseau } = await getSetting(db, "horaires");
  const today = localDateKey(new Date(), fuseau);
  const asked = first(params.semaine);
  const monday = mondayOf(isDateKey(asked) ? asked : today);
  const team = await listTeam(db);
  const asked2 = first(params.personne);
  const personne = team.some((p) => p.id === asked2) ? (asked2 ?? null) : null;
  const week = weekRange(monday, fuseau);
  const items = await listAgenda(db, user, { from: week.from, to: week.to, assigneeId: personne });

  const byDay = new Map<string, AgendaItem[]>(week.days.map((d) => [d, []]));
  for (const item of items) {
    const key = localDateKey(item.startsAt, fuseau);
    (byDay.get(key) ?? byDay.get(week.days[0]))?.push(item);
  }
  const newDay = week.days.includes(today) ? today : monday;

  return (
    <div className="page-container">
      <PageHeader title="Agenda" description="Visites, rappels, rendez-vous et interventions de toute l'équipe. Si la personne est déjà prise sur un créneau, l'agenda le signale avant d'enregistrer." />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <nav className="flex flex-wrap items-center gap-2" aria-label="Semaines">
          <Link href={agendaHref({ semaine: addDays(monday, -7), personne })} className="btn btn-secondary">
            Semaine précédente
          </Link>
          <Link href={agendaHref({ semaine: mondayOf(today), personne })} className="btn btn-ghost">
            Aujourd&apos;hui
          </Link>
          <Link href={agendaHref({ semaine: addDays(monday, 7), personne })} className="btn btn-secondary">
            Semaine suivante
          </Link>
        </nav>
        <p className="text-lg font-semibold">{weekLabel(week.days)}</p>
      </div>

      {team.length > 1 ? (
        <nav className="mb-4 flex flex-wrap gap-2" aria-label="Personne">
          {[{ id: null, name: "Toute l'équipe" }, ...team].map((p) => (
            <Link
              key={p.id ?? "tous"}
              href={agendaHref({ semaine: monday, personne: p.id })}
              aria-current={p.id === personne ? "page" : undefined}
              className={`badge no-underline ${p.id === personne ? "badge-brand" : ""}`}
            >
              {p.name}
            </Link>
          ))}
        </nav>
      ) : null}

      <details className="card mb-6 p-4">
        <summary className="cursor-pointer font-semibold">Noter un rendez-vous</summary>
        <ActionForm action={createAppointmentAction} submitLabel="Enregistrer le rendez-vous" resetOnSuccess className="mt-4">
          <AppointmentFields idPrefix="nouveau" team={team} defaults={{ ...defaultSlot(newDay), kind: "visite", title: "", assigneeId: personne ?? user.id, place: "", notes: "" }} />
        </ActionForm>
      </details>

      <ol className="grid gap-3 lg:grid-cols-7">
        {week.days.map((day) => {
          const list = byDay.get(day) ?? [];
          return (
            <li key={day} className={`card flex flex-col gap-2 p-3 ${day === today ? "ring-2 ring-brand" : ""}`}>
              <h2 className="text-sm font-semibold">
                {dayLabel(day)}
                {day === today ? <span className="ml-2 text-xs font-normal text-muted-foreground">aujourd&apos;hui</span> : null}
              </h2>
              {list.length === 0 ? (
                <p className="text-xs text-muted-foreground">Libre</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {list.map((item) => (
                    <li key={item.key}>
                      <AgendaEntry item={item} />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function AgendaEntry({ item }: { item: AgendaItem }) {
  const done = item.status === "fait" || item.status === "termine";
  const body = (
    <>
      <span className="block font-semibold tabular-nums">
        {formatTime(item.startsAt)}–{formatTime(item.endsAt)}
      </span>
      <span className="block break-words">{item.firstName ? `${item.title} · ${item.firstName}` : item.title}</span>
      <span className="block text-xs text-muted-foreground">
        {[item.source === "rdv" ? item.kindLabel : null, item.people.map((p) => p.name).join(", "), item.place].filter(Boolean).join(" · ")}
        {done ? " · fait" : ""}
      </span>
    </>
  );
  const className = `block rounded-md border-l-4 bg-muted/40 px-2 py-1.5 text-sm ${KIND_BORDER[item.kind]} ${done ? "opacity-60" : ""}`;
  return item.href ? (
    <Link href={item.href} className={`${className} no-underline hover:bg-muted`}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}
