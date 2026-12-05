import { describe, expect, it } from "vitest";
import {
  AGENT_RUN_STATUSES,
  APPROVAL_STATUSES,
  APPROVAL_TYPES,
  JOB_STATUSES,
  LEAD_SOURCES,
  MESSAGE_CHANNELS,
  MESSAGE_STATUSES,
  QUOTE_STATUSES,
  SEGMENTS,
  SERVICES,
  SERVICE_KEYS,
  USER_ROLES,
} from "@/lib/domain";
import {
  AGENT_RUN_STATUS_LABELS,
  APPROVAL_STATUS_LABELS,
  APPROVAL_TYPE_LABELS,
  EMPTY_VALUE,
  JOB_STATUS_LABELS,
  LEAD_SOURCE_LABELS,
  MESSAGE_CHANNEL_LABELS,
  MESSAGE_STATUS_LABELS,
  QUOTE_STATUS_LABELS,
  SEGMENT_LABELS,
  USER_ROLE_LABELS,
  approvalTypeLabel,
  displayName,
  formatAiCost,
  formatDate,
  formatDateTime,
  formatDistanceKm,
  formatDuration,
  formatEuros,
  formatMinutes,
  formatNumber,
  formatPercent,
  formatPhone,
  formatRelativeTime,
  formatSurfaceM2,
  formatTime,
  initials,
  leadSourceLabel,
  messageChannelLabel,
  segmentLabel,
  serviceLabel,
  telHref,
  toDate,
  toIsoString,
  userRoleLabel,
} from "./format";

/** Espace insécable (avant l'unité) et espace fine insécable (milliers). */
const NBSP = " ";
const NNBSP = " ";

describe("dates (Europe/Paris)", () => {
  it("formate une date en heure d'hiver (UTC+1) et d'été (UTC+2)", () => {
    expect(formatDate("2026-11-09T10:00:00Z")).toBe("9 nov. 2026");
    expect(formatTime("2026-11-09T10:00:00Z")).toBe("11:00");
    expect(formatTime("2026-07-14T10:00:00Z")).toBe("12:00");
    expect(formatDateTime("2026-07-14T10:05:00Z")).toBe("14 juil. 2026 à 12:05");
  });

  it("utilise le jour de Paris, pas celui d'UTC", () => {
    // 23 h 30 UTC le 31 décembre = 0 h 30 le 1er janvier à Paris.
    const d = new Date("2026-12-31T23:30:00Z");
    expect(formatDate(d)).toBe("1er janv. 2027");
    expect(formatDate(d, "short")).toBe("01/01/2027");
    expect(formatDate(d, "long")).toBe("vendredi 1er janvier 2027");
    expect(formatDateTime(d)).toBe("1er janv. 2027 à 00:30");
    expect(formatDateTime(d, "short")).toBe("01/01/2027 00:30");
  });

  it("gère les changements d'heure (dernier dimanche de mars et d'octobre)", () => {
    expect(formatTime("2026-03-29T00:59:00Z")).toBe("01:59");
    expect(formatTime("2026-03-29T01:00:00Z")).toBe("03:00");
    expect(formatTime("2026-10-25T00:59:00Z")).toBe("02:59");
    expect(formatTime("2026-10-25T01:00:00Z")).toBe("02:00");
  });

  it("ne décale jamais une date seule (colonne date)", () => {
    expect(formatDate("2026-11-20")).toBe("20 nov. 2026");
    expect(formatDate("2026-01-01", "long")).toBe("jeudi 1er janvier 2026");
    expect(formatDate("2026-03-29", "short")).toBe("29/03/2026");
  });

  it("donne les trois styles", () => {
    const d = "2026-11-09T13:05:00Z";
    expect(formatDate(d, "short")).toBe("09/11/2026");
    expect(formatDate(d, "medium")).toBe("9 nov. 2026");
    expect(formatDate(d, "long")).toBe("lundi 9 novembre 2026");
    expect(formatDateTime(d, "long")).toBe("lundi 9 novembre 2026 à 14:05");
  });

  it("accepte Date, chaîne ISO et millisecondes", () => {
    const iso = "2026-11-09T10:00:00.000Z";
    expect(toDate(new Date(iso))?.toISOString()).toBe(iso);
    expect(toDate(iso)?.toISOString()).toBe(iso);
    expect(toDate(Date.parse(iso))?.toISOString()).toBe(iso);
    expect(toIsoString(iso)).toBe(iso);
  });

  it("rend un tiret pour une valeur absente ou invalide", () => {
    for (const bad of [null, undefined, "", "pas une date", "2026-02-31", new Date("x"), Number.NaN]) {
      expect(toDate(bad)).toBeNull();
      expect(formatDate(bad)).toBe(EMPTY_VALUE);
      expect(formatTime(bad)).toBe(EMPTY_VALUE);
      expect(formatDateTime(bad)).toBe(EMPTY_VALUE);
      expect(formatRelativeTime(bad, new Date())).toBe(EMPTY_VALUE);
    }
    expect(toIsoString(null)).toBeUndefined();
  });
});

describe("temps relatif", () => {
  const now = new Date("2026-11-09T12:00:00Z");
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const MIN = 60_000;
  const H = 60 * MIN;

  it("passé : instant, minutes, heures", () => {
    expect(formatRelativeTime(ago(0), now)).toBe("à l'instant");
    expect(formatRelativeTime(ago(44_000), now)).toBe("à l'instant");
    expect(formatRelativeTime(ago(50_000), now)).toBe(`il y a 1${NBSP}min`);
    expect(formatRelativeTime(ago(5 * MIN + 30_000), now)).toBe(`il y a 5${NBSP}min`);
    expect(formatRelativeTime(ago(59 * MIN), now)).toBe(`il y a 59${NBSP}min`);
    expect(formatRelativeTime(ago(H), now)).toBe(`il y a 1${NBSP}h`);
    expect(formatRelativeTime(ago(23 * H + 59 * MIN), now)).toBe(`il y a 23${NBSP}h`);
  });

  it("passé : hier, jours du calendrier de Paris, puis la date", () => {
    expect(formatRelativeTime(ago(24 * H), now)).toBe("hier");
    // 30 heures plus tôt = 8 novembre à 7 h (Paris) : la veille.
    expect(formatRelativeTime(ago(30 * H), now)).toBe("hier");
    // 40 heures plus tôt = 7 novembre à 21 h (Paris) : deux jours de calendrier.
    expect(formatRelativeTime(ago(40 * H), now)).toBe(`il y a 2${NBSP}j`);
    expect(formatRelativeTime(ago(30 * 24 * H), now)).toBe(`il y a 30${NBSP}j`);
    expect(formatRelativeTime(ago(31 * 24 * H), now)).toBe("le 9 oct. 2026");
  });

  it("futur : symétrique", () => {
    const inMs = (ms: number) => new Date(now.getTime() + ms);
    expect(formatRelativeTime(inMs(10_000), now)).toBe("à l'instant");
    expect(formatRelativeTime(inMs(5 * MIN), now)).toBe(`dans 5${NBSP}min`);
    expect(formatRelativeTime(inMs(3 * H), now)).toBe(`dans 3${NBSP}h`);
    expect(formatRelativeTime(inMs(24 * H), now)).toBe("demain");
    expect(formatRelativeTime(inMs(4 * 24 * H), now)).toBe(`dans 4${NBSP}j`);
    expect(formatRelativeTime(inMs(60 * 24 * H), now)).toBe("le 8 janv. 2027");
  });

  it("accepte une date seule et une horloge invalide", () => {
    expect(formatRelativeTime("2026-11-07", now)).toBe(`il y a 2${NBSP}j`);
    expect(formatRelativeTime(now, new Date("x"))).toBe(EMPTY_VALUE);
  });
});

describe("nombres", () => {
  it("groupe les milliers et utilise la virgule décimale", () => {
    expect(formatNumber(0)).toBe("0");
    expect(formatNumber(1234)).toBe(`1${NNBSP}234`);
    expect(formatNumber(1234567.891, { digits: 2 })).toBe(`1${NNBSP}234${NNBSP}567,89`);
    expect(formatNumber(-1234.5, { digits: 1 })).toBe(`-1${NNBSP}234,5`);
    expect(formatNumber(12.5, { digits: 2 })).toBe("12,50");
    expect(formatNumber(12.5, { digits: 2, trimZeros: true })).toBe("12,5");
    expect(formatNumber(12, { digits: 2, trimZeros: true })).toBe("12");
  });

  it("n'écrit jamais « -0 », « NaN » ni « Infinity »", () => {
    expect(formatNumber(-0.004, { digits: 2 })).toBe("0,00");
    expect(formatNumber(-0)).toBe("0");
    for (const bad of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(formatNumber(bad)).toBe(EMPTY_VALUE);
      expect(formatPercent(bad)).toBe(EMPTY_VALUE);
      expect(formatEuros(bad)).toBe(EMPTY_VALUE);
      expect(formatAiCost(bad)).toBe(EMPTY_VALUE);
      expect(formatDistanceKm(bad)).toBe(EMPTY_VALUE);
      expect(formatSurfaceM2(bad)).toBe(EMPTY_VALUE);
      expect(formatDuration(bad)).toBe(EMPTY_VALUE);
      expect(formatMinutes(bad)).toBe(EMPTY_VALUE);
    }
  });

  it("pourcentage à partir d'une proportion", () => {
    expect(formatPercent(0.456)).toBe(`46${NBSP}%`);
    expect(formatPercent(0.456, 1)).toBe(`45,6${NBSP}%`);
    expect(formatPercent(0)).toBe(`0${NBSP}%`);
    expect(formatPercent(1)).toBe(`100${NBSP}%`);
    expect(formatPercent(12.5)).toBe(`1${NNBSP}250${NBSP}%`);
  });
});

describe("montants", () => {
  it("euros à partir de centimes entiers", () => {
    expect(formatEuros(18_000)).toBe(`180,00${NBSP}€`);
    expect(formatEuros(0)).toBe(`0,00${NBSP}€`);
    expect(formatEuros(5)).toBe(`0,05${NBSP}€`);
    expect(formatEuros(9_999)).toBe(`99,99${NBSP}€`);
    expect(formatEuros(123_456_789)).toBe(`1${NNBSP}234${NNBSP}567,89${NBSP}€`);
    expect(formatEuros(-1_250)).toBe(`-12,50${NBSP}€`);
  });

  it("peut masquer les centimes d'un montant rond", () => {
    expect(formatEuros(18_000, { hideZeroCents: true })).toBe(`180${NBSP}€`);
    expect(formatEuros(18_050, { hideZeroCents: true })).toBe(`180,50${NBSP}€`);
  });

  it("reste exact sur les valeurs piégeuses des flottants", () => {
    // 1,15 × 100 = 114,99999999999999 en flottant : le calcul en centimes entiers l'évite.
    expect(formatEuros(115)).toBe(`1,15${NBSP}€`);
    expect(formatEuros(100_005)).toBe(`1${NNBSP}000,05${NBSP}€`);
    expect(formatEuros(2_999_999_999)).toBe(`29${NNBSP}999${NNBSP}999,99${NBSP}€`);
  });

  it("coût IA à partir de micro-euros", () => {
    expect(formatAiCost(0)).toBe(`0,00${NBSP}€`);
    expect(formatAiCost(12_345_678)).toBe(`12,35${NBSP}€`);
    expect(formatAiCost(1_000_000)).toBe(`1,00${NBSP}€`);
    expect(formatAiCost(50_000)).toBe(`0,05${NBSP}€`);
    expect(formatAiCost(15_300)).toBe(`0,0153${NBSP}€`);
    expect(formatAiCost(1_000)).toBe(`0,001${NBSP}€`);
    expect(formatAiCost(480)).toBe(`0,0005${NBSP}€`);
    expect(formatAiCost(40)).toBe(`<${NBSP}0,0001${NBSP}€`);
    expect(formatAiCost(999_990)).toBe(`1,00${NBSP}€`);
    expect(formatAiCost(1_234_567_890)).toBe(`1${NNBSP}234,57${NBSP}€`);
  });
});

describe("distances, surfaces et durées", () => {
  it("distance en kilomètres", () => {
    expect(formatDistanceKm(12.44)).toBe(`12,4${NBSP}km`);
    expect(formatDistanceKm(3)).toBe(`3${NBSP}km`);
    expect(formatDistanceKm(0.4)).toBe(`0,4${NBSP}km`);
    expect(formatDistanceKm(0)).toBe(`0${NBSP}km`);
    expect(formatDistanceKm(120.6)).toBe(`121${NBSP}km`);
    expect(formatDistanceKm(-1)).toBe(EMPTY_VALUE);
  });

  it("surface", () => {
    expect(formatSurfaceM2(45)).toBe(`45${NBSP}m²`);
    expect(formatSurfaceM2(45.5)).toBe(`45,5${NBSP}m²`);
    expect(formatSurfaceM2(1200)).toBe(`1${NNBSP}200${NBSP}m²`);
  });

  it("durée d'exécution (millisecondes)", () => {
    expect(formatDuration(0)).toBe(`0${NBSP}ms`);
    expect(formatDuration(850)).toBe(`850${NBSP}ms`);
    expect(formatDuration(2_400)).toBe(`2,4${NBSP}s`);
    expect(formatDuration(2_000)).toBe(`2${NBSP}s`);
    expect(formatDuration(42_000)).toBe(`42${NBSP}s`);
    expect(formatDuration(185_000)).toBe(`3${NBSP}min${NBSP}05${NBSP}s`);
    expect(formatDuration(3_900_000)).toBe(`1${NBSP}h${NBSP}05${NBSP}min`);
    expect(formatDuration(-5)).toBe(EMPTY_VALUE);
  });

  it("durée de travail (minutes)", () => {
    expect(formatMinutes(0)).toBe(`0${NBSP}min`);
    expect(formatMinutes(45)).toBe(`45${NBSP}min`);
    expect(formatMinutes(60)).toBe(`1${NBSP}h`);
    expect(formatMinutes(90)).toBe(`1${NBSP}h${NBSP}30`);
    expect(formatMinutes(125)).toBe(`2${NBSP}h${NBSP}05`);
  });
});

describe("personnes", () => {
  it("initiales", () => {
    expect(initials("Camille Martin")).toBe("CM");
    expect(initials("  jean-pierre   de la fontaine ")).toBe("JF");
    expect(initials("élodie")).toBe("É");
    expect(initials("c.martin@exemple.fr")).toBe("CM");
    expect(initials("contact@exemple.fr")).toBe("C");
    expect(initials("")).toBe("?");
    expect(initials(null)).toBe("?");
    expect(initials("--- ...")).toBe("?");
  });

  it("nom d'affichage « Prénom N. »", () => {
    expect(displayName({ firstName: "Camille", lastName: "Martin" })).toBe("Camille M.");
    expect(displayName({ firstName: " camille ", lastName: " d'Arc " })).toBe("camille D.");
    expect(displayName({ firstName: "Camille", lastName: null })).toBe("Camille");
    expect(displayName({ firstName: null, lastName: "Martin" })).toBe("Martin");
    expect(displayName({ fullName: "Camille Anne Martin" })).toBe("Camille M.");
    expect(displayName({ fullName: "Camille" })).toBe("Camille");
  });

  it("replis : société, email, puis libellé neutre", () => {
    expect(displayName({ companyName: "Syndic Durand", email: "a@exemple.fr" })).toBe("Syndic Durand");
    expect(displayName({ email: "a@exemple.fr" })).toBe("a@exemple.fr");
    expect(displayName({})).toBe("Sans nom");
    expect(displayName(null, "Contact")).toBe("Contact");
    expect(displayName({ firstName: "  ", lastName: "" }, "Contact")).toBe("Contact");
  });

  it("téléphone lisible et lien tel:", () => {
    expect(formatPhone("+33612345678")).toBe("06 12 34 56 78");
    expect(formatPhone("06.12.34.56.78")).toBe("06 12 34 56 78");
    expect(formatPhone("+32 470 12 34 56")).toBe("+32 470 12 34 56");
    expect(formatPhone(null)).toBe(EMPTY_VALUE);
    expect(telHref("+33 6 12 34 56 78")).toBe("tel:+33612345678");
    expect(telHref("06 12 34 56 78")).toBe("tel:0612345678");
    expect(telHref("")).toBeNull();
    expect(telHref("n/a")).toBeNull();
  });
});

describe("libellés", () => {
  it("service : catalogue, clé inconnue, valeur absente", () => {
    for (const key of SERVICE_KEYS) expect(serviceLabel(key)).toBe(SERVICES[key].label);
    expect(serviceLabel("fin_de_bail")).toBe("Ménage fin de bail / état des lieux");
    expect(serviceLabel("vitrerie")).toBe("vitrerie");
    expect(serviceLabel(null)).toBe("Prestation à préciser");
    expect(serviceLabel("  ", "Non précisé")).toBe("Non précisé");
    // Une clé héritée d'Object.prototype n'est pas un service.
    expect(serviceLabel("toString")).toBe("toString");
  });

  it("chaque valeur du domaine a un libellé", () => {
    const tables: Array<[readonly string[], Record<string, string>]> = [
      [LEAD_SOURCES, LEAD_SOURCE_LABELS],
      [SEGMENTS, SEGMENT_LABELS],
      [USER_ROLES, USER_ROLE_LABELS],
      [APPROVAL_TYPES, APPROVAL_TYPE_LABELS],
      [APPROVAL_STATUSES, APPROVAL_STATUS_LABELS],
      [MESSAGE_CHANNELS, MESSAGE_CHANNEL_LABELS],
      [MESSAGE_STATUSES, MESSAGE_STATUS_LABELS],
      [AGENT_RUN_STATUSES, AGENT_RUN_STATUS_LABELS],
      [QUOTE_STATUSES, QUOTE_STATUS_LABELS],
      [JOB_STATUSES, JOB_STATUS_LABELS],
    ];
    for (const [values, labels] of tables) {
      expect(Object.keys(labels).sort()).toEqual([...values].sort());
      for (const value of values) expect(labels[value].trim().length).toBeGreaterThan(0);
    }
  });

  it("recherches avec repli", () => {
    expect(leadSourceLabel("meta_lead_ads")).toBe("Publicité Meta");
    expect(leadSourceLabel("inconnue")).toBe("inconnue");
    expect(leadSourceLabel(null)).toBe("Source inconnue");
    expect(segmentLabel("copropriete")).toBe("Copropriété");
    expect(segmentLabel(undefined)).toBe("Segment à préciser");
    expect(approvalTypeLabel("reponse_avis")).toBe("Réponse à un avis");
    expect(messageChannelLabel("sms")).toBe("SMS");
    expect(userRoleLabel("proprietaire")).toBe("Propriétaire");
    expect(userRoleLabel("constructor")).toBe("constructor");
  });
});
