/**
 * Bornes du mois civil dans un fuseau horaire donné (ex. « Europe/Paris »),
 * sans dépendance externe : on s'appuie sur `Intl.DateTimeFormat`.
 */

type WallClock = { year: number; month: number; day: number; hour: number; minute: number; second: number };

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    // Lève une RangeError explicite si le fuseau est inconnu.
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Heure murale (locale) d'un instant dans un fuseau. */
export function wallClockInTimeZone(instant: Date, timeZone: string): WallClock {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const part = parts.find((p) => p.type === type);
    if (!part) throw new Error(`Fuseau ${timeZone} : composante « ${type} » introuvable`);
    return Number(part.value);
  };
  const hour = get("hour");
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    // Certains moteurs renvoient « 24 » pour minuit malgré hourCycle h23.
    hour: hour === 24 ? 0 : hour,
    minute: get("minute"),
    second: get("second"),
  };
}

/** Décalage (ms) entre l'heure murale du fuseau et UTC à un instant donné. */
function offsetMs(timestamp: number, timeZone: string): number {
  const wholeSeconds = Math.floor(timestamp / 1000) * 1000;
  const w = wallClockInTimeZone(new Date(wholeSeconds), timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - wholeSeconds;
}

/** Instant UTC correspondant à minuit (heure murale) d'un jour donné dans le fuseau. */
export function zonedMidnightToUtc(year: number, month: number, day: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day, 0, 0, 0);
  const firstOffset = offsetMs(guess, timeZone);
  let ts = guess - firstOffset;
  // Second passage : corrige le cas où le décalage change entre l'estimation et le résultat (heure d'été).
  const secondOffset = offsetMs(ts, timeZone);
  if (secondOffset !== firstOffset) ts = guess - secondOffset;
  return new Date(ts);
}

/**
 * Début (inclus) et fin (exclue) du mois civil contenant `now`, dans le fuseau donné.
 * Ex. : le 9 novembre 2026 à Paris -> [2026-10-31T23:00:00Z, 2026-11-30T23:00:00Z[.
 */
export function monthBoundsInTimeZone(now: Date, timeZone: string): { start: Date; end: Date } {
  const { year, month } = wallClockInTimeZone(now, timeZone);
  const start = zonedMidnightToUtc(year, month, 1, timeZone);
  const end = month === 12 ? zonedMidnightToUtc(year + 1, 1, 1, timeZone) : zonedMidnightToUtc(year, month + 1, 1, timeZone);
  return { start, end };
}
