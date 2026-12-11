import "server-only";
/**
 * Réglages > « Site et prestations » : trois valeurs jusqu'ici modifiables seulement en base.
 * - prestations proposées (`collecte.prestationsProposees`) : site, formulaires, agent 1 ;
 * - présentation de la zone sur le site (`site` : nom de la zone, secteurs et leurs communes) ;
 * - page « Tarifs » du site (`site.afficherTarifs`) ;
 * - check-list proposée à chaque nouvelle intervention (`interventions.checklist`).
 * Propriétaire uniquement (`settings:edit`), revérifié ici.
 */
import { z } from "zod";
import type { Db } from "@/db/types";
import { can } from "@/lib/auth/roles";
import { SERVICE_KEYS, type ServiceKey } from "@/lib/domain";
import { updateSetting } from "@/lib/settings";
import { whatsappHref } from "@/lib/site/identity";
import { actionError, actionErrorFromZod, actionOk, type ActionResult } from "./context";
import { FORBIDDEN, formObject, type Actor } from "./settings";

const SERVICE_SET = new Set<string>(SERVICE_KEYS);

/** Prestations cochées (`prestation` répété). */
export async function saveOfferedServices(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const picked = [...new Set(form.getAll("prestation").map(String))].filter((k): k is ServiceKey => SERVICE_SET.has(k));
  if (picked.length === 0) return actionError("Cochez au moins une prestation.");
  await updateSetting(db, "collecte", actor.id, (current) => ({ ...current, prestationsProposees: picked }));
  return actionOk("Prestations enregistrées : le site, les formulaires et l'agent 1 n'en proposent plus d'autres.");
}

const CITYCODE = /^(\d{2}|2A|2B)\d{3}$/;

/** « AAAA-MM-JJ » qui existe au calendrier (le 31 février est refusé). */
function isCivilDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** « 77288, 77285 77152 » → codes INSEE ; erreur avec les codes illisibles. */
export function parseCitycodes(text: string): { codes: string[] } | { invalid: string[] } {
  const parts = text
    .split(/[\s,;]+/)
    .map((p) => p.trim().toUpperCase())
    .filter(Boolean);
  const invalid = parts.filter((p) => !CITYCODE.test(p));
  if (invalid.length > 0) return { invalid };
  return { codes: [...new Set(parts)] };
}

export const SITE_SECTORS_MAX = 8;

/** Nom de la zone et secteurs (`secteur_<i>_nom`, `secteur_<i>_ville`, `secteur_<i>_communes`) ; lignes vides ignorées. */
export async function saveSiteSettings(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const values = formObject(form);
  const nomZone = String(values.nomZone ?? "").trim();
  if (nomZone.length > 80) return actionError("Nom de la zone : 80 caractères au plus.", { nomZone: "80 caractères au plus." });
  const secteurs: Array<{ nom: string; ville: string; communes: string[] }> = [];
  for (let i = 0; i < SITE_SECTORS_MAX + 2; i++) {
    const nom = String(values[`secteur_${i}_nom`] ?? "").trim();
    const ville = String(values[`secteur_${i}_ville`] ?? "").trim();
    const communesText = String(values[`secteur_${i}_communes`] ?? "").trim();
    if (!nom && !ville && !communesText) continue;
    if (!nom || !ville) return actionError(`Secteur ${i + 1} : nom et ville principale sont obligatoires.`);
    if (nom.length > 80 || ville.length > 80) return actionError(`Secteur ${i + 1} : 80 caractères au plus par champ.`);
    const parsed = parseCitycodes(communesText);
    if ("invalid" in parsed) return actionError(`Secteur ${i + 1} : codes INSEE illisibles (${parsed.invalid.slice(0, 5).join(", ")}). Exemple : 77288 pour Melun.`);
    if (parsed.codes.length > 40) return actionError(`Secteur ${i + 1} : 40 communes au plus.`);
    secteurs.push({ nom, ville, communes: parsed.codes });
  }
  if (secteurs.length > SITE_SECTORS_MAX) return actionError(`${SITE_SECTORS_MAX} secteurs au plus.`);
  await updateSetting(db, "site", actor.id, (current) => ({ ...current, nomZone, secteurs }));
  return actionOk("Présentation de la zone enregistrée : le site est à jour.");
}

/** Page « Tarifs » du site : case `afficherTarifs` (prix tirés de la grille, jamais saisis ici). */
export async function saveSitePricesSettings(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const afficherTarifs = form.get("afficherTarifs") === "on";
  await updateSetting(db, "site", actor.id, (current) => ({ ...current, afficherTarifs }));
  return actionOk(
    afficherTarifs
      ? "Page Tarifs publiée : elle affiche les prix de la grille tarifaire des vitres."
      : "Page Tarifs retirée : le site n'affiche plus aucun prix.",
  );
}

/**
 * Promesses annoncées sur le site : numéro WhatsApp public, délai d'envoi du devis, week-end,
 * date des premières interventions. Rien n'est affiché tant que le champ est vide, à 0 ou décoché.
 * Avec elles, le bloc « En vidéo » de l'accueil (affiché ou masqué).
 */
export async function saveSitePromisesSettings(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const whatsapp = String(form.get("whatsapp") ?? "").trim();
  if (whatsapp !== "" && whatsappHref(whatsapp) === null) {
    return actionError("Numéro WhatsApp illisible.", { whatsapp: "Numéro attendu : 07 12 34 56 78 ou +33 7 12 34 56 78." });
  }
  const rawDelay = String(form.get("devisSousHeures") ?? "").trim();
  const devisSousHeures = rawDelay === "" ? 0 : Number(rawDelay);
  if (!/^\d{0,3}$/.test(rawDelay) || devisSousHeures > 168) {
    return actionError("Délai du devis illisible.", { devisSousHeures: "Nombre d'heures attendu (ex. 24), ou vide." });
  }
  const interventionWeekend = form.get("interventionWeekend") === "on";
  const rawStart = String(form.get("debutInterventions") ?? "").trim();
  if (rawStart !== "" && !isCivilDate(rawStart)) {
    return actionError("Date des premières interventions illisible.", { debutInterventions: "Date attendue (jour, mois, année), ou vide." });
  }
  const debutInterventions = rawStart === "" ? null : rawStart;
  const afficherVideos = form.get("afficherVideos") === "on";
  await updateSetting(db, "site", actor.id, (current) => ({ ...current, whatsapp, devisSousHeures, interventionWeekend, debutInterventions, afficherVideos }));
  return actionOk("Promesses du site enregistrées : le site est à jour.");
}

const ChecklistFormSchema = z.object({
  checklist: z
    .string()
    .transform((v) =>
      v
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.string().max(120, "Un point de la check-list dépasse 120 caractères.")).max(20, "20 points au plus.")),
});

/** Check-list des nouvelles interventions : un point par ligne (les interventions existantes gardent la leur). */
export async function saveChecklistSettings(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const parsed = ChecklistFormSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  await updateSetting(db, "interventions", actor.id, (current) => ({ ...current, checklist: parsed.data.checklist }));
  return actionOk("Check-list enregistrée pour les prochaines interventions.");
}
