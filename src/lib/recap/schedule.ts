import { wallClockIn, zonedWallTimeToInstant } from "@/lib/messaging/channel";

/**
 * Heure d'envoi du récapitulatif du matin (fonctions PURES).
 *
 * L'heure (`horaires.recapMatin`) et le fuseau (`horaires.fuseau`) sont des réglages : la fonction
 * planifiée passe donc à intervalle fixe et regarde si un récapitulatif est dû. Chaque jour local
 * a UN créneau ; la période couverte va du créneau de la veille à celui du jour, si bien qu'une
 * demande figure dans un seul récapitulatif, même si l'envoi part en retard.
 */

/** Un passage manqué (service indisponible) peut encore envoyer jusqu'à 3 h après l'heure réglée. */
export const RECAP_CATCH_UP_MS = 3 * 60 * 60_000;

export type RecapPrefs = { time: string; timeZone: string };

export type RecapSlot = {
  /** Jour local du récapitulatif (AAAA-MM-JJ) : il entre dans la clé d'idempotence. */
  date: string;
  /** Heure prévue de l'envoi ; fin (exclue) de la période couverte. */
  scheduledAt: Date;
  /** Début (inclus) de la période couverte : l'heure prévue de la veille. */
  periodStart: Date;
};

function parseHhmm(value: string): { hour: number; minute: number } {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) throw new Error(`Heure du récapitulatif invalide (HH:MM attendu) : ${value}`);
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

/** Jour civil décalé de `offset` jours (Date.UTC normalise les fins de mois et d'année). */
function shiftDay(day: { year: number; month: number; day: number }, offset: number) {
  const d = new Date(Date.UTC(day.year, day.month - 1, day.day + offset));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function isoDay(day: { year: number; month: number; day: number }): string {
  return `${day.year}-${String(day.month).padStart(2, "0")}-${String(day.day).padStart(2, "0")}`;
}

/** Créneau du jour local donné (heure d'été gérée : la veille peut durer 23 ou 25 heures). */
export function recapSlotOn(day: { year: number; month: number; day: number }, prefs: RecapPrefs): RecapSlot {
  const { hour, minute } = parseHhmm(prefs.time);
  const previous = shiftDay(day, -1);
  return {
    date: isoDay(day),
    scheduledAt: zonedWallTimeToInstant({ ...day, hour, minute }, prefs.timeZone),
    periodStart: zonedWallTimeToInstant({ ...previous, hour, minute }, prefs.timeZone),
  };
}

/**
 * Créneau à envoyer maintenant, ou null : l'heure prévue est passée depuis moins de
 * `catchUpMs`. Le créneau de la veille est aussi examiné (heure réglée tard le soir, rattrapage
 * après minuit).
 */
export function findDueRecapSlot(now: Date, prefs: RecapPrefs, catchUpMs: number = RECAP_CATCH_UP_MS): RecapSlot | null {
  const today = wallClockIn(now, prefs.timeZone);
  for (const offset of [0, -1]) {
    const slot = recapSlotOn(shiftDay(today, offset), prefs);
    const elapsed = now.getTime() - slot.scheduledAt.getTime();
    if (elapsed >= 0 && elapsed < catchUpMs) return slot;
  }
  return null;
}

/** Dernier créneau dont l'heure est passée (aperçu : le récapitulatif tel qu'il serait parti). */
export function latestRecapSlot(now: Date, prefs: RecapPrefs): RecapSlot {
  const today = wallClockIn(now, prefs.timeZone);
  const slot = recapSlotOn(today, prefs);
  return slot.scheduledAt.getTime() <= now.getTime() ? slot : recapSlotOn(shiftDay(today, -1), prefs);
}
