import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { leadEvents } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { addDays, listAgenda, localDateKey, startOfLocalDay, type AgendaItem } from "@/lib/agenda";
import { can, type CurrentUser } from "@/lib/auth";
import { LEAD_EVENT_TYPES, listLeadsForPipeline } from "@/lib/crm";
import { INBOUND_SOURCES, LEAD_STATUSES, isWindowService } from "@/lib/domain";
import { CALLED_BACK_STATUSES } from "@/lib/notify/callback";
import { displayName, formatRelativeTime, serviceLabel } from "./format";

/**
 * « Ma journée » : ce qu'une personne a à faire en ouvrant le CRM (demande du dirigeant du
 * 8 décembre 2026, pour les assistantes à distance).
 *
 * - À appeler : les demandes entrantes que personne n'a encore rappelées (même règle que
 *   l'alerte de rappel : pas encore « Contacté », aucune note d'appel). Une assistante ne voit
 *   que les siennes, le propriétaire les voit toutes.
 * - Rappels : les rappels téléphoniques notés à son nom dans l'agenda, d'aujourd'hui ou en retard.
 * - Aujourd'hui : ses autres créneaux du jour (visites, rendez-vous, interventions).
 */

/** Un rappel oublié reste affiché tant qu'il n'est pas fait ou annulé, sur un mois au plus. */
const CALLBACK_LOOKBACK_DAYS = 30;
/** Au-delà, la liste renvoie vers le pipeline. */
export const TODAY_CALL_LIMIT = 30;

export type TodayCall = {
  id: string;
  firstName: string;
  service: string;
  city: string | null;
  /** « il y a 12 min » */
  age: string;
  receivedAt: Date;
  /** Script d'appel pour les vitres, fiche de la demande sinon. */
  href: string;
  withScript: boolean;
};

export type TodayData = {
  /** Date du jour au calendrier de l'entreprise, « AAAA-MM-JJ ». */
  today: string;
  toCall: TodayCall[];
  /** Nombre réel de demandes à appeler (la liste est limitée à `TODAY_CALL_LIMIT`). */
  toCallTotal: number;
  callbacks: Array<AgendaItem & { overdue: boolean; isToday: boolean }>;
  agenda: AgendaItem[];
  tomorrowCount: number;
};

const OPEN_STATUSES = LEAD_STATUSES.filter((s) => !CALLED_BACK_STATUSES.includes(s));

/** Données de « Ma journée » pour un utilisateur VÉRIFIÉ. */
export async function loadToday(db: DbOrTx, user: Pick<CurrentUser, "id" | "role">, now: Date, timeZone: string): Promise<TodayData> {
  const today = localDateKey(now, timeZone);
  const dayStart = startOfLocalDay(today, timeZone);
  const tomorrowStart = startOfLocalDay(addDays(today, 1), timeZone);

  const [open, items] = await Promise.all([
    listLeadsForPipeline(db, { statuses: OPEN_STATUSES, assignedTo: can(user, "leads:view_all") ? undefined : user.id }),
    listAgenda(db, user, {
      from: startOfLocalDay(addDays(today, -CALLBACK_LOOKBACK_DAYS), timeZone),
      to: startOfLocalDay(addDays(today, 2), timeZone),
      assigneeId: user.id,
    }),
  ]);

  // Seules les personnes qui ont elles-mêmes fait la demande peuvent être appelées.
  const inbound = open.filter((lead) => INBOUND_SOURCES.includes(lead.source));
  const noted =
    inbound.length === 0
      ? []
      : await db
          .selectDistinct({ leadId: leadEvents.leadId })
          .from(leadEvents)
          .where(and(eq(leadEvents.type, LEAD_EVENT_TYPES.noteAppel), inArray(leadEvents.leadId, inbound.map((l) => l.id))));
  const called = new Set(noted.map((n) => n.leadId));
  const waiting = inbound.filter((lead) => !called.has(lead.id));

  const isPendingCallback = (item: AgendaItem) => item.kind === "appel" && item.status === "prevu";
  return {
    today,
    toCallTotal: waiting.length,
    toCall: waiting.slice(0, TODAY_CALL_LIMIT).map((lead) => {
      const withScript = isWindowService(lead.service);
      return {
        id: lead.id,
        firstName: displayName({ firstName: lead.firstName }, "Sans prénom"),
        service: serviceLabel(lead.service),
        city: lead.city,
        age: formatRelativeTime(lead.receivedAt, now),
        receivedAt: lead.receivedAt,
        href: withScript ? `/leads/${lead.id}/appel` : `/leads/${lead.id}`,
        withScript,
      };
    }),
    callbacks: items
      .filter((item) => isPendingCallback(item) && item.startsAt < tomorrowStart)
      .map((item) => ({ ...item, overdue: item.endsAt <= now, isToday: item.startsAt >= dayStart })),
    agenda: items.filter((item) => !isPendingCallback(item) && item.startsAt < tomorrowStart && item.endsAt > dayStart),
    tomorrowCount: items.filter((item) => item.startsAt >= tomorrowStart).length,
  };
}

/** « 3 demandes à appeler, 1 rappel et 2 rendez-vous aujourd'hui. » ; null quand il n'y a rien. */
export function todaySummary(data: Pick<TodayData, "toCallTotal" | "callbacks" | "agenda">): string | null {
  const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
  const parts = [
    data.toCallTotal > 0 ? plural(data.toCallTotal, "demande à appeler", "demandes à appeler") : null,
    data.callbacks.length > 0 ? plural(data.callbacks.length, "rappel à passer", "rappels à passer") : null,
    data.agenda.length > 0 ? `${plural(data.agenda.length, "créneau", "créneaux")} dans l'agenda` : null,
  ].filter((p): p is string => p !== null);
  if (parts.length === 0) return null;
  const head = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} et ${parts[parts.length - 1]}` : parts[0];
  return `${head} aujourd'hui.`;
}
