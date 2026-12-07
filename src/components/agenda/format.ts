/**
 * Mise en forme de l'agenda (fonctions pures) : libellés de jour et de semaine à partir de dates
 * du calendrier « AAAA-MM-JJ », créneau proposé par défaut, couleur de chaque type.
 */
import type { AppointmentKind } from "@/lib/domain";

// Une date du calendrier n'a pas de fuseau : on la formate à midi UTC, en UTC.
const at = (dateKey: string) => new Date(`${dateKey}T12:00:00Z`);
const DAY = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const DAY_MONTH = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });
const DAY_MONTH_YEAR = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** « lun. 7 déc. » */
export function dayLabel(dateKey: string): string {
  return DAY.format(at(dateKey));
}

/** « 7 – 13 décembre 2026 », « 28 décembre 2026 – 3 janvier 2027 ». */
export function weekLabel(days: readonly string[]): string {
  const first = days[0];
  const last = days[days.length - 1];
  if (first.slice(0, 4) !== last.slice(0, 4)) return `${DAY_MONTH_YEAR.format(at(first))} – ${DAY_MONTH_YEAR.format(at(last))}`;
  if (first.slice(5, 7) !== last.slice(5, 7)) return `${DAY_MONTH.format(at(first))} – ${DAY_MONTH_YEAR.format(at(last))}`;
  return `${Number(first.slice(8, 10))} – ${DAY_MONTH_YEAR.format(at(last))}`;
}

/** Créneau proposé dans le formulaire : 9 h – 10 h le jour donné. */
export function defaultSlot(dateKey: string): { date: string; start: string; end: string } {
  return { date: dateKey, start: "09:00", end: "10:00" };
}

/** Couleur de la bordure de chaque entrée (repère visuel, le type est aussi écrit). */
export const KIND_BORDER: Record<AppointmentKind | "intervention", string> = {
  visite: "border-info",
  appel: "border-warning",
  rendez_vous: "border-brand",
  indisponible: "border-border",
  intervention: "border-success",
};
