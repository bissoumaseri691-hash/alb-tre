/**
 * Écran « Réglages » (propriétaire, `settings:edit`) : Société, Zone, Modèles de messages,
 * Collecte, Horaires, Notifications, IA (les utilisateurs sont dans `users.ts`).
 * Chaque fonction reçoit `db` (et ses autres dépendances) et l'utilisateur VÉRIFIÉ, revérifie
 * le droit, valide le formulaire avec Zod puis écrit. Testé sur PGlite.
 */
import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { templates, users, type ServiceArea, type Template } from "@/db/schema";
import type { Db, DbOrTx } from "@/db/types";
import { whatsappRecipient } from "@/lib/notify/callback";
import { can, type CurrentUser } from "@/lib/auth";
import { normalizeEmail, normalizePhone } from "@/lib/crm";
import { GeocodingError, NoActiveServiceAreaError, getActiveServiceArea, updateServiceArea, type Geocoder } from "@/lib/geo";
import { TEMPLATE_KEYS, TEMPLATE_LABELS, TEMPLATE_VARIABLES, findUnknownTemplateVariables, isProspectionTemplate } from "@/lib/messaging";
import { resolveMetaTarget } from "@/lib/meta/mapping";
import { getSetting, updateSetting, type SettingKey, type SettingValue } from "@/lib/settings";
import { actionError, actionErrorFromZod, actionOk, type ActionResult } from "./context";
import {
  geocodePrecisionLabel,
  hasMalformedPlaceholders,
  isValidModelId,
  isValidSiret,
  isValidTimeZone,
  normalizeHhmm,
  normalizeTemplateText,
  normalizeWebUrl,
  parseCitycodes,
  parseDecimal,
  parseMetaFormIds,
} from "./settings-model";

export type Actor = Pick<CurrentUser, "id" | "role">;

export const FORBIDDEN = "Seul le propriétaire peut modifier les réglages.";

export function formObject(form: FormData): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of form.entries()) if (typeof value === "string") out[key] = value;
  return out;
}

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `${max} caractères au plus.`)
    .default("");

const webUrl = (label: string) =>
  text(500).transform((value, ctx) => {
    const url = normalizeWebUrl(value);
    if (url === null) {
      ctx.addIssue({ code: "custom", message: `${label} : adresse web invalide (ex. https://exemple.fr).` });
      return z.NEVER;
    }
    return url;
  });

// ---------------------------------------------------------------------------
// Société
// ---------------------------------------------------------------------------

export const CompanyFormSchema = z.object({
  nom: z.string({ error: "Indiquez le nom commercial." }).trim().min(1, "Indiquez le nom commercial.").max(100, "100 caractères au plus."),
  raisonSociale: text(200),
  siret: text(20)
    .transform((v) => v.replace(/\s+/g, ""))
    .refine((v) => v === "" || isValidSiret(v), "SIRET invalide : 14 chiffres, clé de contrôle comprise."),
  adresse: text(300),
  adressePublique: text(300),
  telephone: text(30).refine((v) => v === "" || normalizePhone(v) !== null, "Numéro de téléphone invalide."),
  email: text(200).transform((v, ctx) => {
    if (v === "") return "";
    const email = normalizeEmail(v);
    if (!email) {
      ctx.addIssue({ code: "custom", message: "Adresse email invalide." });
      return z.NEVER;
    }
    return email;
  }),
  siteWeb: webUrl("Site web"),
  couleurPrincipale: z
    .string({ error: "Choisissez une couleur." })
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "Couleur attendue au format #rrggbb.")
    .transform((v) => v.toLowerCase()),
  lienAvisGoogle: webUrl("Lien d'avis Google"),
  assuranceRcPro: text(500),
  formeJuridique: text(200),
  rcs: text(100),
  directeurPublication: text(100),
  hebergeur: text(300),
  lienFicheGoogle: webUrl("Fiche Google"),
  lienPagesJaunes: webUrl("Fiche PagesJaunes"),
  lienFacebook: webUrl("Page Facebook"),
  lienInstagram: webUrl("Compte Instagram"),
});

/** Nom de départ, à remplacer par le vrai nom : l'écran le signale. */
export const PLACEHOLDER_COMPANY_NAME = "[NOM_SOCIETE]";

export async function saveCompanySettings(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const parsed = CompanyFormSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  await updateSetting(db, "societe", actor.id, (current) => ({ ...current, ...parsed.data }));
  return actionOk("Informations de la société enregistrées.");
}

// ---------------------------------------------------------------------------
// Zone desservie
// ---------------------------------------------------------------------------

export type ZoneView = {
  id: string;
  depotLabel: string | null;
  depotLat: number;
  depotLng: number;
  radiusKm: number;
  includedCitycodes: string[];
  excludedCitycodes: string[];
};

/** Zone active, ou `null` si aucune n'existe (base non initialisée). */
export async function loadZone(db: DbOrTx): Promise<ZoneView | null> {
  let area: ServiceArea;
  try {
    area = await getActiveServiceArea(db);
  } catch (err) {
    if (err instanceof NoActiveServiceAreaError) return null;
    throw err;
  }
  return {
    id: area.id,
    depotLabel: area.depotLabel,
    depotLat: area.depotLat,
    depotLng: area.depotLng,
    radiusKm: area.radiusKm,
    includedCitycodes: area.includedCitycodes,
    excludedCitycodes: area.excludedCitycodes,
  };
}

export const ZoneFormSchema = z.object({
  depotAdresse: z
    .string({ error: "Indiquez l'adresse du dépôt." })
    .trim()
    .min(5, "Indiquez l'adresse du dépôt (numéro, rue, code postal, ville).")
    .max(300, "300 caractères au plus."),
  rayonKm: z
    .string({ error: "Indiquez le rayon." })
    .trim()
    .transform((v) => Number(v.replace(",", ".")))
    .pipe(
      z
        .number({ error: "Rayon : nombre attendu (ex. 25)." })
        .positive("Le rayon doit être supérieur à 0.")
        .max(200, "200 km au plus."),
    ),
  communesIncluses: text(5000),
  communesExclues: text(5000),
});

export type ZoneDeps = { db: Db; geocoder: Geocoder };

/**
 * Enregistre la zone. L'adresse du dépôt n'est géocodée (Géoplateforme) que si elle a changé :
 * l'adresse retenue est le libellé normalisé renvoyé par la Base Adresse Nationale.
 */
export async function saveZoneSettings(deps: ZoneDeps, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const parsed = ZoneFormSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  const { depotAdresse, rayonKm } = parsed.data;

  const included = parseCitycodes(parsed.data.communesIncluses);
  const excluded = parseCitycodes(parsed.data.communesExclues);
  const fieldErrors: Record<string, string> = {};
  if (included.invalid.length) fieldErrors.communesIncluses = `Codes INSEE invalides : ${included.invalid.slice(0, 5).join(", ")}.`;
  if (excluded.invalid.length) fieldErrors.communesExclues = `Codes INSEE invalides : ${excluded.invalid.slice(0, 5).join(", ")}.`;
  const both = included.codes.filter((c) => excluded.codes.includes(c));
  if (both.length) fieldErrors.communesExclues = `Commune à la fois incluse et exclue : ${both.slice(0, 5).join(", ")}.`;
  if (Object.keys(fieldErrors).length) return actionError("Certains champs sont à corriger.", fieldErrors);

  const zone = await loadZone(deps.db);
  if (!zone) return actionError("Aucune zone n'existe encore : lancez « pnpm db:seed » une fois.");

  let depot: { depotLabel: string; depotLat: number; depotLng: number } | null = null;
  let precision: string | null = null;
  if (depotAdresse !== (zone.depotLabel ?? "")) {
    let found;
    try {
      found = await deps.geocoder.geocode({ address: depotAdresse });
    } catch (err) {
      if (err instanceof GeocodingError) {
        return actionError("Le service de géocodage ne répond pas : réessayez dans un instant. Rien n'a été modifié.");
      }
      throw err;
    }
    if (!found) {
      return actionError("Adresse du dépôt introuvable.", {
        depotAdresse: "Adresse introuvable : précisez le numéro, la rue, le code postal et la ville.",
      });
    }
    depot = { depotLabel: found.label, depotLat: found.lat, depotLng: found.lng };
    precision = geocodePrecisionLabel(found.type);
  }

  await updateServiceArea(deps.db, zone.id, {
    ...(depot ?? {}),
    radiusKm: rayonKm,
    includedCitycodes: included.codes,
    excludedCitycodes: excluded.codes,
  });
  return actionOk(
    depot
      ? `Zone enregistrée. Dépôt : ${depot.depotLabel} (précision : ${precision}).`
      : "Zone enregistrée.",
  );
}

// ---------------------------------------------------------------------------
// Modèles de messages
// ---------------------------------------------------------------------------

export type TemplateView = {
  id: string;
  key: string;
  label: string;
  channel: Template["channel"];
  description: string | null;
  subject: string | null;
  body: string;
  /** Variables autorisées dans ce modèle (liste du modèle ∩ variables connues). */
  variables: string[];
  approved: { at: Date; by: string | null } | null;
  /** Version affichée (`updatedAt` ISO) : une approbation ne vaut que pour le texte vu. */
  seen: string;
};

const CHANNEL_ORDER: Record<string, number> = { email: 0, sms: 1 };

function allowedVariables(template: Pick<Template, "variables">): string[] {
  return template.variables.filter((v) => (TEMPLATE_VARIABLES as readonly string[]).includes(v));
}

export async function loadTemplates(db: DbOrTx): Promise<TemplateView[]> {
  const [rows, people] = await Promise.all([
    db.select().from(templates),
    db.select({ id: users.id, fullName: users.fullName, email: users.email }).from(users),
  ]);
  const names = new Map(people.map((p) => [p.id, p.fullName?.trim() || p.email]));
  const rank = (key: string) => {
    const i = (TEMPLATE_KEYS as readonly string[]).indexOf(key);
    return i === -1 ? TEMPLATE_KEYS.length : i;
  };
  return rows
    .sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key) || (CHANNEL_ORDER[a.channel] ?? 9) - (CHANNEL_ORDER[b.channel] ?? 9))
    .map((t) => ({
      id: t.id,
      key: t.key,
      label: (TEMPLATE_LABELS as Record<string, string>)[t.key] ?? t.key,
      channel: t.channel,
      description: t.description,
      subject: t.subject,
      body: t.body,
      variables: allowedVariables(t),
      approved: t.approvedAt ? { at: t.approvedAt, by: t.approvedBy ? (names.get(t.approvedBy) ?? null) : null } : null,
      seen: t.updatedAt.toISOString(),
    }));
}

const Uuid = z.uuid({ error: "Modèle inconnu." });

export const TemplateFormSchema = z.object({
  id: Uuid,
  subject: z.string().max(200, "Objet : 200 caractères au plus.").optional(),
  body: z.string({ error: "Le texte ne peut pas être vide." }).max(5000, "5 000 caractères au plus."),
});

/** Erreurs d'un texte de modèle : accolades mal formées, variables non autorisées. */
function templateTextErrors(textValue: string, allowed: string[]): string | null {
  if (hasMalformedPlaceholders(textValue)) return "Accolades « {{ }} » mal formées : écrivez une variable comme {{prenom}}.";
  const unknown = findUnknownTemplateVariables(textValue, allowed);
  if (unknown.length) return `Variable non autorisée : ${unknown.map((v) => `{{${v}}}`).join(", ")}.`;
  return null;
}

const SMS_MAX_LENGTH = 1000;

/**
 * Enregistre le texte d'un modèle. TOUTE modification d'un modèle pré-approuvé retire son
 * approbation : il repasse en « validation à chaque envoi » jusqu'à une nouvelle approbation.
 */
export async function saveTemplate(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const parsed = TemplateFormSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);

  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(templates).where(eq(templates.id, parsed.data.id)).for("update");
    if (!row) return actionError("Ce modèle n'existe plus.");
    const allowed = allowedVariables(row);
    const body = normalizeTemplateText(parsed.data.body);
    const subject = row.channel === "email" ? normalizeTemplateText(parsed.data.subject ?? "") : null;

    const fieldErrors: Record<string, string> = {};
    if (body === "") fieldErrors.body = "Le texte ne peut pas être vide.";
    else if (row.channel === "sms" && body.length > SMS_MAX_LENGTH) fieldErrors.body = `SMS : ${SMS_MAX_LENGTH} caractères au plus.`;
    else {
      const err = templateTextErrors(body, allowed);
      if (err) fieldErrors.body = err;
    }
    if (subject !== null) {
      if (subject === "") fieldErrors.subject = "Indiquez l'objet de l'email.";
      else if (subject.includes("\n")) fieldErrors.subject = "L'objet tient sur une ligne.";
      else {
        const err = templateTextErrors(subject, allowed);
        if (err) fieldErrors.subject = `Objet : ${err}`;
      }
    }
    if (Object.keys(fieldErrors).length) return actionError("Le modèle n'a pas été enregistré.", fieldErrors);

    if (body === row.body && subject === row.subject) return actionOk("Aucune modification.");
    await tx.update(templates).set({ body, subject, approvedAt: null, approvedBy: null }).where(eq(templates.id, row.id));
    return actionOk(
      row.approvedAt
        ? "Modèle enregistré. Il n'est plus pré-approuvé : relisez-le puis approuvez-le de nouveau."
        : "Modèle enregistré.",
    );
  });
}

export const TemplateDecisionSchema = z.object({
  id: Uuid,
  seen: z.string({ error: "Version inconnue : rechargez la page." }).min(1),
  decision: z.enum(["approuver", "retirer"], { error: "Décision inconnue." }),
});

/**
 * Approuve un modèle (il partira sans validation au cas par cas) ou retire l'approbation.
 * L'approbation ne vaut que pour le texte affiché : si le modèle a changé depuis, refus.
 */
export async function decideTemplate(db: Db, actor: Actor, form: FormData, now: Date): Promise<ActionResult> {
  if (!can(actor, "templates:approve")) return actionError("Seul le propriétaire peut approuver un modèle.");
  const parsed = TemplateDecisionSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  const { id, seen, decision } = parsed.data;

  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(templates).where(eq(templates.id, id)).for("update");
    if (!row) return actionError("Ce modèle n'existe plus.");
    if (decision === "retirer") {
      if (!row.approvedAt) return actionOk("Ce modèle n'était pas pré-approuvé.");
      await tx.update(templates).set({ approvedAt: null, approvedBy: null }).where(eq(templates.id, id));
      return actionOk("Approbation retirée : chaque envoi passera par « À valider ».");
    }
    if (isProspectionTemplate(row.key)) {
      return actionError("Un email de prospection se relit et se valide toujours un par un dans « À valider » : ce modèle ne peut pas être pré-approuvé.");
    }
    if (row.updatedAt.toISOString() !== seen) {
      return actionError("Ce modèle a été modifié depuis l'affichage : rechargez la page et relisez-le avant de l'approuver.");
    }
    const allowed = allowedVariables(row);
    if (templateTextErrors(row.body, allowed) || (row.subject && templateTextErrors(row.subject, allowed))) {
      return actionError("Ce modèle contient une erreur : corrigez-le avant de l'approuver.");
    }
    if (row.approvedAt) return actionOk("Ce modèle est déjà pré-approuvé.");
    await tx.update(templates).set({ approvedAt: now, approvedBy: actor.id }).where(eq(templates.id, id));
    return actionOk("Modèle pré-approuvé : il partira sans validation au cas par cas.");
  });
}

// ---------------------------------------------------------------------------
// Champs numériques et horaires communs
// ---------------------------------------------------------------------------

/** Nombre décimal saisi à la française, borné (`min` inclus ou exclu, `max` inclus). */
const decimal = (label: string, opts: { min: number; minExclusive?: boolean; max: number }) =>
  z.string({ error: `${label} : nombre attendu.` }).transform((raw, ctx) => {
    const n = parseDecimal(raw);
    const tooLow = n !== null && (opts.minExclusive ? n <= opts.min : n < opts.min);
    if (n === null || tooLow || n > opts.max) {
      const range = opts.minExclusive
        ? `supérieur à ${opts.min.toLocaleString("fr-FR")}`
        : `au moins ${opts.min.toLocaleString("fr-FR")}`;
      ctx.addIssue({ code: "custom", message: `${label} : nombre ${range} et au plus ${opts.max.toLocaleString("fr-FR")}.` });
      return z.NEVER;
    }
    return n;
  });

/** Nombre entier borné. */
const integer = (label: string, min: number, max: number) =>
  z.string({ error: `${label} : nombre entier attendu.` }).transform((raw, ctx) => {
    const n = parseDecimal(raw);
    if (n === null || !Number.isInteger(n) || n < min || n > max) {
      ctx.addIssue({ code: "custom", message: `${label} : nombre entier entre ${min} et ${max.toLocaleString("fr-FR")}.` });
      return z.NEVER;
    }
    return n;
  });

const hhmm = (label: string) =>
  z.string({ error: `${label} : heure attendue.` }).transform((raw, ctx) => {
    const value = normalizeHhmm(raw);
    if (value === null) {
      ctx.addIssue({ code: "custom", message: `${label} : heure au format HH:MM.` });
      return z.NEVER;
    }
    return value;
  });

/** Case à cocher : présente (« on ») si cochée, absente sinon. */
const checkbox = z
  .string()
  .optional()
  .transform((v) => v === "on");

// ---------------------------------------------------------------------------
// Collecte
// ---------------------------------------------------------------------------

/** Seule variable des textes de consentement. */
const CONSENT_VARIABLES = ["nom_societe"];

const consentText = (label: string) =>
  z
    .string({ error: `${label} : texte attendu.` })
    .transform((v) => normalizeTemplateText(v).replace(/\s*\n\s*/g, " "))
    .pipe(z.string().min(10, `${label} : 10 caractères au moins.`).max(1000, `${label} : 1 000 caractères au plus.`))
    .superRefine((v, ctx) => {
      if (hasMalformedPlaceholders(v)) {
        ctx.addIssue({ code: "custom", message: `${label} : accolades « {{ }} » mal formées.` });
        return;
      }
      const unknown = findUnknownTemplateVariables(v, CONSENT_VARIABLES);
      if (unknown.length) {
        ctx.addIssue({ code: "custom", message: `${label} : seule la variable {{nom_societe}} est permise.` });
      }
    });

export const CollecteFormSchema = z.object({
  canalComplement: z.enum(["sms", "email"], { error: "Canal du complément : SMS ou email." }),
  delaiRelanceComplementHeures: integer("Délai de relance (heures)", 1, 168),
  texteConsentementMeta: consentText("Texte de consentement Meta"),
  texteConsentementSite: consentText("Texte de consentement du site"),
  alerteLeadNonTraiteMinutes: integer("Alerte demande non traitée (minutes)", 5, 1440),
  validiteLienComplementJours: integer("Validité du lien (jours)", 1, 60),
  formulairesMetaConsentementObligatoire: text(5000),
});

const MAX_MAPPING_ROWS = 100;

/**
 * Lignes « question Meta → champ de la fiche » envoyées par le formulaire (champs répétés
 * `metaCle` / `metaChamp`). Les lignes entièrement vides sont ignorées.
 */
export function parseMetaMappingRows(form: FormData): { mapping: Record<string, string> } | { error: string } {
  const keys = form.getAll("metaCle").map((v) => (typeof v === "string" ? v.trim() : ""));
  const fields = form.getAll("metaChamp").map((v) => (typeof v === "string" ? v.trim() : ""));
  if (keys.length !== fields.length) return { error: "Correspondance du formulaire Meta illisible : rechargez la page." };
  const mapping: Record<string, string> = {};
  let rows = 0;
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    const field = fields[i];
    if (key === "" && field === "") continue;
    rows += 1;
    if (key === "") return { error: `Ligne ${i + 1} : indiquez la clé de la question Meta.` };
    if (key.length > 100) return { error: `Ligne ${i + 1} : clé de 100 caractères au plus.` };
    const target = resolveMetaTarget(field);
    if (!target) return { error: `Ligne ${i + 1} (« ${key} ») : choisissez le champ de la fiche.` };
    if (Object.hasOwn(mapping, key)) return { error: `La clé « ${key} » apparaît deux fois.` };
    mapping[key] = target;
  }
  if (rows > MAX_MAPPING_ROWS) return { error: `${MAX_MAPPING_ROWS} lignes au plus.` };
  return { mapping };
}

export async function saveCollecteSettings(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const parsed = CollecteFormSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  const { formulairesMetaConsentementObligatoire: formsText, ...values } = parsed.data;

  const fieldErrors: Record<string, string> = {};
  const formIds = parseMetaFormIds(formsText);
  if (formIds.invalid.length) {
    fieldErrors.formulairesMetaConsentementObligatoire = `Identifiants de formulaire invalides (chiffres seulement) : ${formIds.invalid.slice(0, 5).join(", ")}.`;
  }
  const rows = parseMetaMappingRows(form);
  if ("error" in rows) fieldErrors.correspondanceFormulaireMeta = rows.error;
  if (Object.keys(fieldErrors).length || "error" in rows) return actionError("Certains champs sont à corriger.", fieldErrors);

  // Fusion avec la valeur actuelle : les réglages absents de cet onglet (prestations proposées…) sont gardés.
  await updateSetting(db, "collecte", actor.id, (current) => ({
    ...current,
    ...values,
    correspondanceFormulaireMeta: rows.mapping,
    formulairesMetaConsentementObligatoire: formIds.ids,
  }));
  return actionOk("Réglages de la collecte enregistrés. Ils s'appliquent aux prochaines demandes.");
}

// ---------------------------------------------------------------------------
// Horaires
// ---------------------------------------------------------------------------

export const HorairesFormSchema = z
  .object({
    fuseau: z
      .string({ error: "Choisissez le fuseau horaire." })
      .trim()
      .refine(isValidTimeZone, "Fuseau horaire inconnu."),
    smsDebut: hhmm("Début des SMS"),
    smsFin: hhmm("Fin des SMS"),
    recapMatin: hhmm("Heure du récapitulatif"),
  })
  .refine((v) => v.smsDebut !== v.smsFin, {
    path: ["smsFin"],
    message: "La plage d'envoi des SMS ne peut pas commencer et finir à la même heure.",
  });

export async function saveHorairesSettings(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const parsed = HorairesFormSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  await updateSetting(db, "horaires", actor.id, () => parsed.data);
  return actionOk("Horaires enregistrés.");
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

/** « 5, 15 » → [5, 15] : délais de relance en minutes (3 au plus, de 1 à 240, croissants). */
const reminderDelays = z
  .string({ error: "Indiquez les délais de relance." })
  .trim()
  .max(40, "Trois délais au plus.")
  .transform((v, ctx) => {
    if (v === "") return [];
    const parts = v.split(/[\s,;]+/).filter(Boolean);
    const values = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : Number.NaN));
    if (values.some((n) => !Number.isInteger(n) || n < 1 || n > 240) || values.length > 3) {
      ctx.addIssue({ code: "custom", message: "Jusqu'à trois délais entre 1 et 240 minutes, séparés par des virgules (ex. 5, 15)." });
      return z.NEVER;
    }
    return [...new Set(values)].sort((a, b) => a - b);
  });

const templateName = (label: string) =>
  text(512).refine((v) => /^[a-z0-9_]*$/.test(v), `${label} : minuscules, chiffres et « _ » seulement, comme chez Meta.`);

export const NotificationsFormSchema = z.object({
  telegramActif: checkbox,
  emailRecapActif: checkbox,
  alerteRappelActive: checkbox,
  relancesRappelMinutes: reminderDelays,
  whatsappModeleAlerte: templateName("Modèle d'alerte"),
  whatsappModeleRelance: templateName("Modèle de relance"),
  whatsappModeleNotification: templateName("Modèle des autres notifications"),
  whatsappLangue: text(10).refine((v) => /^[a-z]{2,3}(_[A-Z]{2})?$/.test(v), "Code de langue attendu (fr, fr_FR…)."),
});

/** Cases cochées « Assigner les nouvelles demandes à » : une ou plusieurs personnes, ou aucune. */
const AssigneesSchema = z.array(z.guid("Personne inconnue.")).max(20, "Trop de personnes choisies.");

export async function saveNotificationsSettings(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const parsed = NotificationsFormSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  const chosen = AssigneesSchema.safeParse([...new Set(form.getAll("assignerNouvellesDemandesA").filter((v): v is string => typeof v === "string" && v.trim() !== ""))]);
  if (!chosen.success) return actionErrorFromZod(chosen.error);
  if (chosen.data.length > 0) {
    const people = await db
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, chosen.data), eq(users.active, true)));
    if (people.length !== chosen.data.length) return actionError("Une personne choisie n'existe pas ou n'est plus active.");
  }
  await updateSetting(db, "notifications", actor.id, (current) => ({ ...current, ...parsed.data, assignerNouvellesDemandesA: chosen.data }));
  return actionOk("Notifications enregistrées.");
}

/**
 * Propriétaires actifs, ceux qui ont un identifiant Telegram et ceux qui ont un numéro utilisable
 * par WhatsApp (destinataires des alertes).
 */
export async function countTelegramRecipients(
  db: DbOrTx,
): Promise<{ owners: number; withTelegram: number; withWhatsapp: number }> {
  const rows = await db
    .select({ chatId: users.telegramChatId, phone: users.phone })
    .from(users)
    .where(and(eq(users.role, "proprietaire"), eq(users.active, true)));
  return {
    owners: rows.length,
    withTelegram: rows.filter((r) => r.chatId !== null && r.chatId !== "").length,
    withWhatsapp: rows.filter((r) => whatsappRecipient(r.phone) !== null).length,
  };
}

// ---------------------------------------------------------------------------
// IA
// ---------------------------------------------------------------------------

const modelId = (label: string) =>
  z
    .string({ error: `${label} : indiquez le modèle.` })
    .trim()
    .toLowerCase()
    .refine(isValidModelId, `${label} : identifiant de modèle invalide (ex. claude-haiku-5-5).`);

export const AiFormSchema = z.object({
  plafondMensuelEur: decimal("Plafond mensuel (€)", { min: 0, minExclusive: true, max: 10000 }),
  modeleTri: modelId("Modèle de tri"),
  modeleRedaction: modelId("Modèle de rédaction"),
  tauxUsdEur: decimal("Taux USD → EUR", { min: 0, minExclusive: true, max: 10 }),
});

type ModelPrices = SettingValue<"ia">["prixModeles"];
const MAX_PRICE_ROWS = 30;

/** Lignes de tarifs (champs répétés `prixModele` / `prixEntree` / `prixSortie`). Lignes vides ignorées. */
export function parsePriceRows(form: FormData): { prices: ModelPrices } | { error: string } {
  const read = (name: string) => form.getAll(name).map((v) => (typeof v === "string" ? v.trim() : ""));
  const models = read("prixModele");
  const inputs = read("prixEntree");
  const outputs = read("prixSortie");
  if (models.length !== inputs.length || models.length !== outputs.length) {
    return { error: "Tableau des tarifs illisible : rechargez la page." };
  }
  const prices: ModelPrices = {};
  for (let i = 0; i < models.length; i += 1) {
    if (models[i] === "" && inputs[i] === "" && outputs[i] === "") continue;
    const model = models[i].toLowerCase();
    if (!isValidModelId(model)) return { error: `Tarif ligne ${i + 1} : identifiant de modèle invalide.` };
    if (Object.hasOwn(prices, model)) return { error: `Le modèle « ${model} » a deux tarifs.` };
    const entree = parseDecimal(inputs[i]);
    const sortie = parseDecimal(outputs[i]);
    if (entree === null || sortie === null || entree < 0 || sortie < 0 || entree > 1000 || sortie > 1000) {
      return { error: `Tarif de « ${model} » : prix en dollars par million de jetons, entre 0 et 1 000.` };
    }
    prices[model] = { entreeUsdParMtok: entree, sortieUsdParMtok: sortie };
  }
  const count = Object.keys(prices).length;
  if (count === 0) return { error: "Indiquez au moins un tarif : sans tarif, aucun appel à l'IA n'est autorisé." };
  if (count > MAX_PRICE_ROWS) return { error: `${MAX_PRICE_ROWS} tarifs au plus.` };
  return { prices };
}

export async function saveAiSettings(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const parsed = AiFormSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  const rows = parsePriceRows(form);
  if ("error" in rows) return actionError("Certains champs sont à corriger.", { prixModeles: rows.error });

  // Un modèle utilisé doit avoir son tarif exact : sinon le coût serait estimé au plus cher.
  const fieldErrors: Record<string, string> = {};
  for (const [field, label] of [
    ["modeleTri", "Modèle de tri"],
    ["modeleRedaction", "Modèle de rédaction"],
  ] as const) {
    const model = parsed.data[field];
    if (!Object.hasOwn(rows.prices, model)) fieldErrors[field] = `${label} : ajoutez le tarif de « ${model} » dans le tableau.`;
  }
  if (Object.keys(fieldErrors).length) return actionError("Certains champs sont à corriger.", fieldErrors);

  await updateSetting(db, "ia", actor.id, () => ({ ...parsed.data, prixModeles: rows.prices }));
  return actionOk("Réglages de l'IA enregistrés.");
}

// ---------------------------------------------------------------------------
// Données des onglets
// ---------------------------------------------------------------------------

export async function loadCompany(db: DbOrTx): Promise<SettingValue<"societe">> {
  return getSetting(db, "societe");
}

/** Réglage d'un onglet (valeur par défaut s'il n'a jamais été enregistré). */
export async function loadSettingsValue<K extends SettingKey>(db: DbOrTx, key: K): Promise<SettingValue<K>> {
  return getSetting(db, key);
}
