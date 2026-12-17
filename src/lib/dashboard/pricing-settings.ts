/**
 * Réglages > Grille tarifaire (phase 2) : lecture des formulaires, validation, enregistrement.
 * Les montants sont saisis en euros (« 12,50 ») et les taux en pour cent (« 12,5 ») : lus comme
 * du texte, convertis en centimes et points de base, jamais par un flottant.
 *
 * Champ de pourcentage VIDE = aucun ajustement (100 % pour une part ou un coefficient, 0 % pour
 * une majoration ou une remise), sauf la hauteur : vide = « sur visite ».
 */
import { z } from "zod";
import type { Db, DbOrTx } from "@/db/types";
import { serviceAreas } from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  SOILING_LEVELS,
  SOILING_LEVEL_LABELS,
  WINDOW_EXTRAS_BY_PLACE,
  WINDOW_FREQUENCIES,
  WINDOW_FREQUENCY_LABELS,
  WINDOW_HEIGHTS,
  WINDOW_HEIGHT_LABELS,
  WINDOW_ITEMS,
  WINDOW_ITEMS_BY_PLACE,
  WINDOW_ITEM_LABELS,
  WINDOW_SIDES,
  WINDOW_SIDES_LABELS,
  WINDOW_PLACES,
  WINDOW_SERVICES,
  windowPlacesForService,
  type ServiceKey,
  type WindowExtra,
  type WindowItem,
} from "@/lib/domain";
import { getActiveServiceArea } from "@/lib/geo";
import { parseEurosToCents, parsePercentToBp, saveWindowGrid, TravelFeesSchema, type ArticlePrice, type TravelFees, type WindowGrid } from "@/lib/pricing";
import { formatQuoteNumber, yearIn } from "@/lib/quotes/numbering";
import { ContratSettingsSchema, getSetting, OffreBienvenueSettingsSchema, RemunerationSettingsSchema, updateSetting } from "@/lib/settings";
import { can } from "@/lib/auth";
import { actionError, actionErrorFromZod, actionOk, type ActionResult } from "./context";
import { FORBIDDEN, formObject, type Actor } from "./settings";

// ---------------------------------------------------------------------------
// Champs proposés selon la prestation
// ---------------------------------------------------------------------------

export type WindowGridFields = {
  items: WindowItem[];
  extras: WindowExtra[];
  /** Hauteur (maison, commerce, copropriété). */
  height: boolean;
  /** Étages sans ascenseur (appartement). */
  floors: boolean;
};

/** Types de vitres, options et accès proposés pour une prestation (d'après ses lieux). */
export function windowGridFields(service: ServiceKey): WindowGridFields {
  const places = windowPlacesForService(service);
  const items = WINDOW_ITEMS.filter((item) => places.some((p) => WINDOW_ITEMS_BY_PLACE[p].includes(item)));
  const extras = (["veranda", "petitsCarreaux", "encadrements", "finDeChantier"] as const).filter((e) => places.some((p) => WINDOW_EXTRAS_BY_PLACE[p].includes(e)));
  return { items, extras, height: places.some((p) => p !== "appartement"), floors: places.includes("appartement") };
}

// ---------------------------------------------------------------------------
// Grille des vitres
// ---------------------------------------------------------------------------

export type GridFormResult = { ok: true; grid: WindowGrid; minimumCents: number } | { ok: false; fieldErrors: Record<string, string> };

/** Lit le formulaire d'une grille (champs nommés `prix_fenetres`, `cotes_exterieur`…). */
export function parseWindowGridForm(service: ServiceKey, values: Record<string, unknown>): GridFormResult {
  const fields = windowGridFields(service);
  const errors: Record<string, string> = {};
  const raw = (name: string) => (typeof values[name] === "string" ? (values[name] as string).trim() : "");

  const euros = (name: string, label: string, required = false): number | null => {
    const v = raw(name);
    if (v === "") {
      if (required) errors[name] = `${label} : indiquez un montant.`;
      return null;
    }
    const cents = parseEurosToCents(v);
    if (cents === null || cents > 10_000_000) errors[name] = `${label} : montant en euros attendu (ex. 12,50).`;
    return cents;
  };
  const percent = (name: string, label: string, empty: number | null, max = 100_000): number | null => {
    const v = raw(name);
    if (v === "") return empty;
    const bp = parsePercentToBp(v);
    if (bp === null || bp > max) errors[name] = `${label} : pourcentage attendu (ex. 60 ou 12,5).`;
    return bp;
  };
  const number = (name: string, label: string, max: number, empty: number): number => {
    const v = raw(name).replace(",", ".");
    if (v === "") return empty;
    const n = Number(v);
    if (!/^\d+(\.\d+)?$/.test(v) || n > max) {
      errors[name] = `${label} : nombre attendu.`;
      return empty;
    }
    return n;
  };

  const articles = Object.fromEntries(WINDOW_ITEMS.map((item) => [item, null])) as WindowGrid["articles"];
  for (const item of fields.items) {
    const name = WINDOW_ITEM_LABELS[item].toLowerCase();
    const price = euros(`prix_${item}`, `Prix des ${name}`);
    const minutes = number(`minutes_${item}`, `Temps des ${name}`, 600, 0);
    if (price !== null) articles[item] = { prixCents: price, minutes };
  }
  const priced = fields.items.some((item) => articles[item] !== null);
  if (!priced) errors.prix_fenetres = errors.prix_fenetres ?? "Indiquez le prix d'au moins un type de vitre.";

  const cotesBp = Object.fromEntries(
    WINDOW_SIDES.map((s) => [s, percent(`cotes_${s}`, `Côtés « ${WINDOW_SIDES_LABELS[s].toLowerCase()} »`, 10_000) ?? 10_000]),
  ) as WindowGrid["cotesBp"];
  const salissureBp = Object.fromEntries(
    SOILING_LEVELS.map((l) => [l, percent(`salissure_${l}`, `Salissure « ${SOILING_LEVEL_LABELS[l].toLowerCase()} »`, 10_000) ?? 10_000]),
  ) as WindowGrid["salissureBp"];
  const hauteurBp = Object.fromEntries(
    WINDOW_HEIGHTS.map((h) => [
      h,
      fields.height ? percent(`hauteur_${h}`, `Hauteur « ${WINDOW_HEIGHT_LABELS[h].toLowerCase()} »`, h === "plain_pied" ? 0 : null) : 0,
    ]),
  ) as WindowGrid["hauteurBp"];
  const frequenceRemiseBp = Object.fromEntries(
    WINDOW_FREQUENCIES.map((f) => [f, percent(`frequence_${f}`, `Remise « ${WINDOW_FREQUENCY_LABELS[f].toLowerCase()} »`, 0, 10_000) ?? 0]),
  ) as WindowGrid["frequenceRemiseBp"];

  const forfait = (prefix: string, label: string): ArticlePrice | null => {
    if (!fields.extras.includes("veranda")) return null;
    const price = euros(`${prefix}_prix`, label);
    return price === null ? null : { prixCents: price, minutes: number(`${prefix}_minutes`, "Minutes", 600, 0) };
  };
  const veranda = forfait("veranda", "Forfait véranda");
  const verandaToit = forfait("verandaToit", "Forfait véranda avec toit");
  const verandaToitGrande = forfait("verandaToitGrande", "Forfait grande véranda avec toit");
  const minimumCents = euros("minimum", "Minimum de facturation") ?? 0;
  const minimumPonctuelCents = euros("minimumPonctuel", "Minimum d'un passage unique");
  const finDeChantierBp = fields.extras.includes("finDeChantier") ? (percent("finDeChantier", "Fin de chantier", 0) ?? 0) : 0;
  const visite = raw("visiteAuDela");
  let visiteAuDelaDeVitres: number | null = null;
  if (visite !== "") {
    if (!/^\d{1,5}$/.test(visite) || Number(visite) < 1) errors.visiteAuDela = "Nombre de vitres attendu (ex. 60), ou vide.";
    else visiteAuDelaDeVitres = Number(visite);
  }

  const grid: WindowGrid = {
    articles,
    cotesBp,
    salissureBp,
    petitsCarreauxBp: fields.extras.includes("petitsCarreaux") ? (percent("petitsCarreaux", "Petits carreaux", 0) ?? 0) : 0,
    encadrementsBp: fields.extras.includes("encadrements") ? (percent("encadrements", "Rails et encadrements très encrassés", 0) ?? 0) : 0,
    veranda,
    hauteurBp,
    etageSansAscenseur: fields.floors
      ? { aPartirDe: Math.trunc(number("etage_aPartirDe", "Étage", 100, 0)), parEtageCents: euros("etage_prix", "Supplément par étage") ?? 0 }
      : { aPartirDe: 0, parEtageCents: 0 },
    frequenceRemiseBp,
    visiteAuDelaDeVitres,
    // Champs facultatifs : absents quand ils ne servent pas (grille identique à l'ancien format).
    ...(finDeChantierBp > 0 ? { finDeChantierBp } : {}),
    ...(minimumPonctuelCents !== null ? { minimumPonctuelCents } : {}),
    ...(verandaToit ? { verandaToit } : {}),
    ...(verandaToitGrande ? { verandaToitGrande } : {}),
    ...(raw("remiseDesLe2ePassage") !== "" ? { remiseDesLe2ePassage: true } : {}),
  };
  return Object.keys(errors).length > 0 ? { ok: false, fieldErrors: errors } : { ok: true, grid, minimumCents };
}

const ServiceFieldSchema = z.string().refine((v): v is ServiceKey => (WINDOW_SERVICES as readonly string[]).includes(v), "Prestation inconnue.");

export async function saveWindowGridSettings(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const values = formObject(form);
  const service = ServiceFieldSchema.safeParse(values.service);
  if (!service.success) return actionError("Prestation inconnue : rechargez la page.");
  const parsed = parseWindowGridForm(service.data as ServiceKey, values);
  if (!parsed.ok) return actionError("Certains champs sont à corriger.", parsed.fieldErrors);
  await saveWindowGrid(db, service.data as ServiceKey, parsed.grid, parsed.minimumCents);
  return actionOk("Grille enregistrée. Les prochains devis l'utiliseront.");
}

// ---------------------------------------------------------------------------
// Réglages des devis
// ---------------------------------------------------------------------------

const percentField = (label: string) =>
  z
    .string({ error: `${label} : indiquez un pourcentage.` })
    .trim()
    .transform((v, ctx) => {
      const bp = parsePercentToBp(v);
      if (bp === null || bp > 10_000) {
        ctx.addIssue({ code: "custom", message: `${label} : pourcentage entre 0 et 100 attendu.` });
        return z.NEVER;
      }
      return bp;
    });

const intField = (label: string, min: number, max: number) =>
  z
    .string({ error: `${label} : indiquez un nombre.` })
    .trim()
    .transform((v, ctx) => {
      if (!/^\d{1,5}$/.test(v) || Number(v) < min || Number(v) > max) {
        ctx.addIssue({ code: "custom", message: `${label} : nombre entier entre ${min} et ${max}.` });
        return z.NEVER;
      }
      return Number(v);
    });

export const DevisFormSchema = z
  .object({
    tvaMode: z.enum(["franchise", "assujetti"], { error: "Choisissez le régime de TVA." }),
    tauxTvaParticulier: percentField("TVA particuliers"),
    tauxTvaPro: percentField("TVA professionnels"),
    plancherHoraire: z
      .string()
      .trim()
      .transform((v, ctx) => {
        const cents = parseEurosToCents(v);
        if (cents === null || cents > 100_000) {
          ctx.addIssue({ code: "custom", message: "Plancher horaire : montant en euros attendu (ex. 26)." });
          return z.NEVER;
        }
        return cents;
      }),
    validiteJours: intField("Validité", 1, 365),
    seuilDeuxAgentsMinutes: intField("Seuil", 15, 2400),
    sapActif: z
      .string()
      .optional()
      .transform((v) => v === "on"),
    sapNumeroDeclaration: z.string().trim().max(40, "40 caractères au plus.").default(""),
    sapCooperative: z.string().trim().max(80, "80 caractères au plus.").default(""),
    sapCooperativeLien: z
      .string()
      .trim()
      .max(300, "300 caractères au plus.")
      .default("")
      .refine((v) => v === "" || /^https:\/\/[^\s]+$/.test(v), "Adresse web attendue, commençant par https://."),
    // Champ vide : 10 % (entretien de la maison, art. 279 i du CGI).
    sapCooperativeTva: z
      .string()
      .trim()
      .default("")
      .transform((v) => (v === "" ? "10" : v))
      .pipe(percentField("TVA de la coopérative")),
    sapAvanceImmediate: z
      .string()
      .optional()
      .transform((v) => v === "on"),
    conditionsPaiement: z.string().trim().max(1000, "1 000 caractères au plus.").default(""),
  })
  .refine((v) => !v.sapActif || v.sapNumeroDeclaration.length > 0, {
    message: "Indiquez le numéro de déclaration « services à la personne » pour afficher le crédit d'impôt.",
    path: ["sapNumeroDeclaration"],
  });

export async function saveDevisSettings(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const parsed = DevisFormSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  const v = parsed.data;
  await updateSetting(db, "devis", actor.id, () => ({
    tvaMode: v.tvaMode,
    tauxTvaParticulierBp: v.tauxTvaParticulier,
    tauxTvaProBp: v.tauxTvaPro,
    plancherHoraireCents: v.plancherHoraire,
    validiteJours: v.validiteJours,
    seuilDeuxAgentsMinutes: v.seuilDeuxAgentsMinutes,
    sapActif: v.sapActif,
    sapNumeroDeclaration: v.sapNumeroDeclaration,
    sapCooperative: v.sapCooperative,
    sapCooperativeLien: v.sapCooperativeLien,
    sapCooperativeTvaBp: v.sapCooperativeTva,
    sapAvanceImmediate: v.sapAvanceImmediate,
    conditionsPaiement: v.conditionsPaiement,
  }));
  return actionOk("Réglages des devis enregistrés.");
}

// ---------------------------------------------------------------------------
// Offre de bienvenue
// ---------------------------------------------------------------------------

const optionalDate = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : null));

export const WelcomeOfferFormSchema = z.object({
  active: z
    .string()
    .optional()
    .transform((v) => v === "on"),
  remise: z
    .string({ error: "Remise : indiquez un pourcentage." })
    .trim()
    .transform((v, ctx) => {
      const bp = parsePercentToBp(v);
      if (bp === null || bp < 100 || bp > 5000) {
        ctx.addIssue({ code: "custom", message: "Remise : pourcentage entre 1 et 50 attendu (ex. 20)." });
        return z.NEVER;
      }
      return bp;
    }),
  du: optionalDate,
  au: optionalDate,
  libelle: z.string({ error: "Indiquez le libellé de la ligne du devis." }).trim(),
});

/**
 * Offre de bienvenue (remise sur la 1re intervention, celle des publicités). Lieux : cases
 * `lieux` répétées. Validation finale par le schéma du réglage (dates, ordre, libellé).
 */
export async function saveWelcomeOfferSettings(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const parsed = WelcomeOfferFormSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  const lieux = WINDOW_PLACES.filter((p) => form.getAll("lieux").includes(p));
  const value = { active: parsed.data.active, remiseBp: parsed.data.remise, du: parsed.data.du, au: parsed.data.au, lieux, libelle: parsed.data.libelle };
  const checked = OffreBienvenueSettingsSchema.safeParse(value);
  if (!checked.success) return actionErrorFromZod(checked.error);
  await updateSetting(db, "offreBienvenue", actor.id, () => checked.data);
  return actionOk(
    checked.data.active
      ? "Offre de bienvenue enregistrée et active : les prochains pré-devis des nouveaux clients concernés l'appliqueront."
      : "Offre de bienvenue enregistrée (désactivée).",
  );
}

// ---------------------------------------------------------------------------
// Contrat d'entretien (passages réguliers)
// ---------------------------------------------------------------------------

export const ContractFormSchema = z.object({
  dureeMois: intField("Durée d'engagement", 0, 24),
  preavisJours: intField("Préavis", 0, 90),
  delaiReportHeures: intField("Délai de report", 0, 168),
  garantie: z.string().trim().max(600, "Garantie : 600 caractères au plus.").default(""),
  mediateur: z.string().trim().max(400, "Médiateur : 400 caractères au plus.").default(""),
  clausesSupplementaires: z.string().trim().max(3000, "Clauses particulières : 3 000 caractères au plus.").default(""),
});

/**
 * Clauses du contrat d'entretien. Elles s'appliquent aux contrats établis APRÈS l'enregistrement :
 * un contrat déjà établi garde son texte (figé à la validation du devis).
 */
export async function saveContractSettings(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const parsed = ContractFormSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  const checked = ContratSettingsSchema.safeParse(parsed.data);
  if (!checked.success) return actionErrorFromZod(checked.error);
  await updateSetting(db, "contrat", actor.id, () => checked.data);
  return actionOk("Clauses du contrat enregistrées : elles valent pour les prochains devis validés.");
}

// ---------------------------------------------------------------------------
// Numérotation des devis
// ---------------------------------------------------------------------------

export const NumberingFormSchema = z.object({
  prefixe: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{1,4}$/, "Préfixe : 1 à 4 lettres (ex. D)."),
  dernier: intField("Dernier numéro", 0, 999_999),
});

/**
 * Reprendre une numérotation existante : préfixe et dernier numéro DÉJÀ utilisé cette année.
 * Jamais en arrière (un numéro attribué ne doit pas resservir) : refus sous le dernier numéro connu.
 */
export async function saveNumberingSettings(db: Db, actor: Actor, form: FormData, now: Date = new Date()): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const parsed = NumberingFormSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  const v = parsed.data;
  const { fuseau } = await getSetting(db, "horaires");
  const year = yearIn(now, fuseau);
  let refused: string | null = null;
  await updateSetting(db, "numerotation", actor.id, (current) => {
    const currentLast = current.annee === year ? current.dernier : 0;
    if (v.prefixe === current.prefixe && v.dernier < currentLast) {
      refused = `Impossible de revenir en arrière : le dernier numéro attribué cette année est ${currentLast}.`;
      return current;
    }
    return { prefixe: v.prefixe, annee: year, dernier: v.dernier };
  });
  if (refused) return actionError(refused, { dernier: refused });
  return actionOk(`Numérotation enregistrée : le prochain devis validé portera le n° ${formatQuoteNumber(v.prefixe, year, v.dernier + 1)}.`);
}

// ---------------------------------------------------------------------------
// Frais de déplacement
// ---------------------------------------------------------------------------

/** Lignes répétées `trancheKm` / `trancheMontant` ; lignes vides ignorées. */
export function parseTravelRows(form: FormData): { fees: TravelFees } | { error: string } {
  const read = (name: string) => form.getAll(name).map((v) => (typeof v === "string" ? v.trim() : ""));
  const kms = read("trancheKm");
  const amounts = read("trancheMontant");
  if (kms.length !== amounts.length) return { error: "Tableau des déplacements illisible : rechargez la page." };
  const tranches: TravelFees["tranches"] = [];
  for (let i = 0; i < kms.length; i += 1) {
    if (kms[i] === "" && amounts[i] === "") continue;
    const km = Number(kms[i].replace(",", "."));
    if (!/^\d+([.,]\d+)?$/.test(kms[i]) || km <= 0 || km > 500) return { error: `Ligne ${i + 1} : distance en km attendue (ex. 10).` };
    const cents = parseEurosToCents(amounts[i] === "" ? "0" : amounts[i]);
    if (cents === null) return { error: `Ligne ${i + 1} : montant en euros attendu (ex. 8 ou 0).` };
    tranches.push({ jusquaKm: km, montantCents: cents });
  }
  tranches.sort((a, b) => a.jusquaKm - b.jusquaKm);
  const parsed = TravelFeesSchema.safeParse({ tranches });
  if (!parsed.success) return { error: "Deux tranches ont la même distance, ou il y en a plus de 10." };
  return { fees: parsed.data };
}

export async function saveTravelFees(db: DbOrTx, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const parsed = parseTravelRows(form);
  if ("error" in parsed) return actionError(parsed.error);
  const area = await getActiveServiceArea(db);
  await db.update(serviceAreas).set({ travelFees: parsed.fees, updatedAt: new Date() }).where(eq(serviceAreas.id, area.id));
  return actionOk("Frais de déplacement enregistrés.");
}

// ---------------------------------------------------------------------------
// Rémunération des assistantes
// ---------------------------------------------------------------------------

const commissionRate = (label: string) =>
  percentField(label).refine((bp) => bp <= 5000, `${label} : 50 % au plus.`);

export const RemunerationFormSchema = z.object({
  active: z
    .string()
    .optional()
    .transform((v) => v === "on"),
  taux: commissionRate("Taux courant"),
  seuil: z
    .string({ error: "Seuil : indiquez un montant." })
    .trim()
    .transform((v, ctx) => {
      const cents = parseEurosToCents(v);
      if (cents === null || cents < 0) {
        ctx.addIssue({ code: "custom", message: "Seuil : montant en euros attendu (ex. 200)." });
        return z.NEVER;
      }
      return cents;
    }),
  tauxGrosChantier: commissionRate("Taux gros chantier"),
});

/** Taux de rémunération des assistantes. Les sommes déjà acquises ne sont jamais recalculées. */
export async function saveRemunerationSettings(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const parsed = RemunerationFormSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  const checked = RemunerationSettingsSchema.safeParse({
    active: parsed.data.active,
    tauxBp: parsed.data.taux,
    seuilGrosChantierCents: parsed.data.seuil,
    tauxGrosChantierBp: parsed.data.tauxGrosChantier,
  });
  if (!checked.success) return actionErrorFromZod(checked.error);
  await updateSetting(db, "remuneration", actor.id, () => checked.data);
  return actionOk(
    checked.data.active
      ? "Rémunération enregistrée et active : elle s'applique aux prochaines prestations effectuées."
      : "Rémunération enregistrée (désactivée : aucune nouvelle somme ne sera comptée).",
  );
}
