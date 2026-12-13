import "server-only";
/**
 * Réglages > « Veille B2B » (agent 5) : activités recherchées et exclues (codes NAF), sociétés
 * sans salarié écartées ou non. Propriétaire uniquement (`settings:edit`), revérifié ici.
 */
import { z } from "zod";
import type { Db } from "@/db/types";
import { can } from "@/lib/auth/roles";
import { updateSetting, type SettingValue } from "@/lib/settings";
import { actionError, actionOk, type ActionResult } from "./context";
import { FORBIDDEN, formObject, type Actor } from "./settings";

type NafEntry = SettingValue<"veille">["nafCibles"][number];

/** Une ligne : « 47.73Z Pharmacies », « 47 — Commerce », « 4773Z : Pharmacies ». */
const LINE_RE = /^(\d{2}(?:\.?\d{1,2}[A-Za-z]?)?)\s*(?:[—–:-]\s*)?(\S.*)$/;
export const MAX_NAF_LINES = 80;
export const MAX_PROSPECTION_EMAILS_PER_DAY = 100;
export const MAX_FOLLOW_UP_DAYS = 30;

/** Lignes lisibles (code en majuscules, libellé coupé à 80 caractères) et lignes refusées. */
export function parseNafLines(text: string): { entries: NafEntry[]; invalid: string[] } {
  const entries: NafEntry[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = LINE_RE.exec(line);
    if (!m) {
      invalid.push(line.slice(0, 40));
      continue;
    }
    const code = m[1].toUpperCase();
    if (seen.has(code.replace(".", ""))) continue;
    seen.add(code.replace(".", ""));
    entries.push({ code, libelle: m[2].trim().slice(0, 80) });
  }
  return { entries, invalid };
}

/** Délai en jours saisi dans le formulaire : null si vide (valeur gardée), false si invalide. */
function daysField(raw: unknown): number | null | false {
  const text = String(raw ?? "").trim();
  if (text === "") return null;
  const n = Number(text);
  return Number.isInteger(n) && n >= 0 && n <= MAX_FOLLOW_UP_DAYS ? n : false;
}

/** Une ligne d'activité des commerces : code NAF complet, « 10.71C Boulangeries » ou « 1071C Boulangeries ». */
export function parseExactNafLines(text: string): { entries: NafEntry[]; invalid: string[] } {
  const { entries, invalid } = parseNafLines(text);
  const exact: NafEntry[] = [];
  for (const e of entries) {
    const m = /^(\d{2})\.?(\d{2})([A-Z])$/.exec(e.code);
    if (m) exact.push({ code: `${m[1]}.${m[2]}${m[3]}`, libelle: e.libelle });
    else invalid.push(`${e.code} ${e.libelle}`.slice(0, 40));
  }
  return { entries: exact, invalid };
}

export const MAX_LOCAL_BUSINESS_LINES = 40;
export const MAX_LOCAL_BUSINESSES_PER_DAY = 16;
export const MAX_LOCAL_BUSINESS_RADIUS_KM = 50;

export async function saveVeilleSettings(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const values = formObject(form);
  const cibles = parseNafLines(String(values.nafCibles ?? ""));
  const exclus = parseNafLines(String(values.nafExclus ?? ""));
  if (cibles.invalid.length > 0) {
    return actionError(`Ligne illisible dans les activités recherchées : « ${cibles.invalid[0]} ». Écrivez le code puis le libellé, ex. « 47.73Z Pharmacies ».`, { nafCibles: "Code NAF puis libellé." });
  }
  if (exclus.invalid.length > 0) {
    return actionError(`Ligne illisible dans les activités exclues : « ${exclus.invalid[0]} ». Écrivez le code puis le libellé, ex. « 81.2 Nettoyage ».`, { nafExclus: "Code NAF puis libellé." });
  }
  if (cibles.entries.length > MAX_NAF_LINES || exclus.entries.length > MAX_NAF_LINES) return actionError(`${MAX_NAF_LINES} lignes au plus par liste.`);
  const perDayRaw = String(values.emailsProspectionParJour ?? "").trim();
  const perDay = perDayRaw === "" ? null : Number(perDayRaw);
  if (perDay !== null && (!Number.isInteger(perDay) || perDay < 0 || perDay > MAX_PROSPECTION_EMAILS_PER_DAY)) {
    return actionError(`Emails de prospection par jour : un nombre entier de 0 à ${MAX_PROSPECTION_EMAILS_PER_DAY}.`, { emailsProspectionParJour: `De 0 à ${MAX_PROSPECTION_EMAILS_PER_DAY}.` });
  }
  const relance = daysField(values.relanceProspectionJours);
  if (relance === false) {
    return actionError(`Relance : un nombre entier de jours, de 0 à ${MAX_FOLLOW_UP_DAYS}.`, { relanceProspectionJours: `De 0 à ${MAX_FOLLOW_UP_DAYS}.` });
  }
  const derniere = daysField(values.derniereProspectionJours);
  if (derniere === false) {
    return actionError(`Dernier email : un nombre entier de jours, de 0 à ${MAX_FOLLOW_UP_DAYS}.`, { derniereProspectionJours: `De 0 à ${MAX_FOLLOW_UP_DAYS}.` });
  }
  const commerces = parseExactNafLines(String(values.commercesNaf ?? ""));
  if (commerces.invalid.length > 0) {
    return actionError(`Ligne illisible dans les commerces du secteur : « ${commerces.invalid[0]} ». Écrivez le code NAF complet puis le libellé, ex. « 10.71C Boulangeries ».`, {
      commercesNaf: "Code NAF complet puis libellé.",
    });
  }
  if (commerces.entries.length > MAX_LOCAL_BUSINESS_LINES) return actionError(`${MAX_LOCAL_BUSINESS_LINES} activités au plus pour les commerces du secteur.`);
  const localRaw = String(values.commercesParJour ?? "").trim();
  const local = localRaw === "" ? null : Number(localRaw);
  if (local !== null && (!Number.isInteger(local) || local < 0 || local > MAX_LOCAL_BUSINESSES_PER_DAY)) {
    return actionError(`Commerces du secteur par jour : un nombre entier de 0 à ${MAX_LOCAL_BUSINESSES_PER_DAY}.`, { commercesParJour: `De 0 à ${MAX_LOCAL_BUSINESSES_PER_DAY}.` });
  }
  const radiusRaw = String(values.commercesRayonKm ?? "").trim();
  const radius = radiusRaw === "" ? null : Number(radiusRaw);
  if (radius !== null && (!Number.isInteger(radius) || radius < 1 || radius > MAX_LOCAL_BUSINESS_RADIUS_KM)) {
    return actionError(`Rayon de recherche des commerces : un nombre entier de 1 à ${MAX_LOCAL_BUSINESS_RADIUS_KM} km.`, { commercesRayonKm: `De 1 à ${MAX_LOCAL_BUSINESS_RADIUS_KM} km.` });
  }
  const copyRaw = String(values.copieProspection ?? "").trim().toLowerCase();
  if (copyRaw !== "" && !z.email().max(254).safeParse(copyRaw).success) {
    return actionError("Copie des emails de prospection : adresse email invalide (laissez vide pour ne pas recevoir de copie).", { copieProspection: "Adresse email invalide." });
  }
  await updateSetting(db, "veille", actor.id, (current) => ({
    nafCibles: cibles.entries,
    nafExclus: exclus.entries,
    ecarterSansSalarie: values.ecarterSansSalarie === "on",
    emailsProspectionParJour: perDay ?? current.emailsProspectionParJour,
    relanceProspectionJours: relance ?? current.relanceProspectionJours,
    derniereProspectionJours: derniere ?? current.derniereProspectionJours,
    rechercheEmailAuto: values.rechercheEmailAuto === "on",
    commercesParJour: local ?? current.commercesParJour,
    commercesRayonKm: radius ?? current.commercesRayonKm,
    copieProspection: copyRaw,
    commercesNaf: commerces.entries,
  }));
  return actionOk("Réglages de la veille enregistrés : ils s'appliquent dès la prochaine collecte.");
}
