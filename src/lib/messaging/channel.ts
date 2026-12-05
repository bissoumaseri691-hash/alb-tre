import { isMobilePhone, normalizeEmail } from "@/lib/crm/normalize";

/**
 * Choix du canal d'un message automatique.
 *
 * Règles :
 * - SMS uniquement vers un mobile, et uniquement dans la plage horaire réglée (fuseau de la société) ;
 * - le canal préféré est pris s'il est disponible et autorisé maintenant ;
 * - hors plage SMS : email s'il existe, sinon SMS différé (`notBefore` = prochaine ouverture de la plage) ;
 * - null si ni email valide ni mobile.
 */

export type ChannelPrefs = {
  preferred: "sms" | "email";
  /** HH:MM, heure locale du fuseau. */
  smsStart: string;
  smsEnd: string;
  /** Fuseau IANA, ex. Europe/Paris. */
  timezone: string;
};

export type ChannelChoice = { channel: "sms" | "email"; notBefore?: Date };

export function chooseChannel(
  contact: { email?: string | null; phoneE164?: string | null },
  prefs: ChannelPrefs,
  now: Date,
): ChannelChoice | null {
  const email = normalizeEmail(contact.email);
  const mobile = contact.phoneE164 && isMobilePhone(contact.phoneE164) ? contact.phoneE164 : null;
  if (!email && !mobile) return null;

  const smsOpen = mobile ? isWithinSmsWindow(now, prefs) : false;

  if (prefs.preferred === "sms") {
    if (mobile && smsOpen) return { channel: "sms" };
    if (email) return { channel: "email" };
  } else {
    if (email) return { channel: "email" };
    if (mobile && smsOpen) return { channel: "sms" };
  }
  // Seul un mobile est disponible et la plage SMS est fermée : on diffère.
  return { channel: "sms", notBefore: nextSmsWindowStart(now, prefs) };
}

// ---------------------------------------------------------------------------
// Heures locales (sans dépendance) : Intl donne l'heure murale du fuseau, changements
// d'heure compris.
// ---------------------------------------------------------------------------

type WallClock = { year: number; month: number; day: number; hour: number; minute: number; second: number };

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Heure murale de `instant` dans le fuseau `timeZone`. */
export function wallClockIn(instant: Date, timeZone: string): WallClock {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour") % 24,
    minute: get("minute"),
    second: get("second"),
  };
}

/** Décalage (ms) du fuseau par rapport à UTC à cet instant (positif à l'est). */
function offsetMs(instant: Date, timeZone: string): number {
  const w = wallClockIn(instant, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** Instant correspondant à une heure murale donnée dans un fuseau (gère l'heure d'été). */
export function zonedWallTimeToInstant(
  wall: { year: number; month: number; day: number; hour: number; minute: number },
  timeZone: string,
): Date {
  const guess = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, 0);
  const first = offsetMs(new Date(guess), timeZone);
  let instant = guess - first;
  const second = offsetMs(new Date(instant), timeZone);
  if (second !== first) instant = guess - second;
  return new Date(instant);
}

function parseHhmm(value: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) throw new Error(`Heure invalide (HH:MM attendu) : ${value}`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Vrai si l'heure locale est dans [smsStart, smsEnd[ (plage de nuit gérée si début > fin). */
export function isWithinSmsWindow(now: Date, prefs: Pick<ChannelPrefs, "smsStart" | "smsEnd" | "timezone">): boolean {
  const start = parseHhmm(prefs.smsStart);
  const end = parseHhmm(prefs.smsEnd);
  const w = wallClockIn(now, prefs.timezone);
  const minutes = w.hour * 60 + w.minute;
  if (start === end) return false;
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

/** Prochaine ouverture de la plage SMS (aujourd'hui si l'heure de début n'est pas passée, sinon demain). */
export function nextSmsWindowStart(now: Date, prefs: Pick<ChannelPrefs, "smsStart" | "timezone">): Date {
  const start = parseHhmm(prefs.smsStart);
  const w = wallClockIn(now, prefs.timezone);
  const minutes = w.hour * 60 + w.minute;
  const dayOffset = minutes < start ? 0 : 1;
  // Date.UTC normalise le passage au mois / à l'année suivants.
  const day = new Date(Date.UTC(w.year, w.month - 1, w.day + dayOffset));
  return zonedWallTimeToInstant(
    {
      year: day.getUTCFullYear(),
      month: day.getUTCMonth() + 1,
      day: day.getUTCDate(),
      hour: Math.floor(start / 60),
      minute: start % 60,
    },
    prefs.timezone,
  );
}
