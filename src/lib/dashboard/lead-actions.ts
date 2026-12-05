import "server-only";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { users, type Lead } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { can, canEditLead, type CurrentUser } from "@/lib/auth";
import {
  InvalidTransitionError,
  LEAD_EVENT_TYPES,
  addLeadNote,
  canTransition,
  changeLeadStatus,
  describeForbiddenTransition,
  recordLeadEvent,
  updateLeadDetails,
  type LeadDetailsPatch,
} from "@/lib/crm";
import {
  LEAD_STATUSES,
  LEAD_STATUS_LABELS,
  LOSS_REASONS,
  REJECTION_REASONS,
  SERVICE_KEYS,
  SOILING_LEVELS,
} from "@/lib/domain";
import { actionError, actionErrorFromZod, actionOk, findAccessibleLead, type ActionResult } from "./context";
import { stillMissing, RELAUNCHABLE_STATUSES } from "./lead-model";

/**
 * Logique des actions de la fiche lead et du pipeline. Chaque fonction reçoit la base et
 * l'utilisateur VÉRIFIÉ (l'action serveur appelle d'abord sa barrière d'accès), revérifie
 * l'accès à la demande et renvoie un `ActionResult` (jamais d'exception pour un refus).
 */

type Actor = Pick<CurrentUser, "id" | "role">;

const NOT_FOUND = "Demande introuvable ou inaccessible.";
const READ_ONLY = "Vous ne pouvez pas modifier cette demande.";

const uuid = z.uuid({ error: "Identifiant invalide." });
const blankToUndefined = (v: unknown) => (v === "" || v === null ? undefined : v);

async function editableLead(db: DbOrTx, user: Actor, leadId: unknown): Promise<Lead | ActionResult> {
  const lead = await findAccessibleLead(db, user, leadId);
  if (!lead) return actionError(NOT_FOUND);
  if (!canEditLead(user, lead)) return actionError(READ_ONLY);
  return lead;
}

function isResult(value: Lead | ActionResult): value is ActionResult {
  return "ok" in value;
}

// ---------------------------------------------------------------------------
// Changement de statut (pipeline et fiche)
// ---------------------------------------------------------------------------

export const MoveLeadSchema = z.object({
  leadId: uuid,
  to: z.enum(LEAD_STATUSES, { error: "Statut inconnu." }),
  rejectionReason: z.preprocess(blankToUndefined, z.enum(REJECTION_REASONS).optional()),
  lossReason: z.preprocess(blankToUndefined, z.enum(LOSS_REASONS).optional()),
  detail: z.preprocess(blankToUndefined, z.string().trim().max(500).optional()),
});

/** Identifiant de demande d'une entrée quelconque (pour la barrière d'accès, avant validation). */
export function leadIdOf(input: unknown): unknown {
  if (input instanceof FormData) return input.get("leadId");
  return input && typeof input === "object" ? (input as Record<string, unknown>).leadId : undefined;
}

export async function moveLead(db: DbOrTx, user: Actor, input: unknown): Promise<ActionResult> {
  const raw = input instanceof FormData ? Object.fromEntries(input) : input;
  const parsed = MoveLeadSchema.safeParse(raw);
  if (!parsed.success) return actionErrorFromZod(parsed.error, "Changement de statut invalide.");
  const { leadId, to, rejectionReason, lossReason, detail } = parsed.data;

  const lead = await editableLead(db, user, leadId);
  if (isResult(lead)) return lead;
  if (lead.status === to) return actionOk();
  if (!canTransition(lead.status, to, "humain")) return actionError(describeForbiddenTransition(lead.status, to, "humain"));
  if (to === "rejete" && !rejectionReason) {
    return actionError("Choisissez le motif du rejet.", { rejectionReason: "Motif obligatoire." });
  }
  if (to === "perdu" && !lossReason) {
    return actionError("Choisissez le motif de la perte.", { lossReason: "Motif obligatoire." });
  }

  try {
    await changeLeadStatus(db, {
      leadId,
      to,
      ...(to === "rejete" ? { rejectionReason } : {}),
      ...(to === "perdu" ? { lossReason } : {}),
      detail: detail ?? null,
      actorType: "humain",
      actorId: user.id,
    });
  } catch (err) {
    if (err instanceof InvalidTransitionError) return actionError(err.message);
    throw err;
  }
  return actionOk(`Demande passée en « ${LEAD_STATUS_LABELS[to]} ».`);
}

// ---------------------------------------------------------------------------
// Fiche de chiffrage
// ---------------------------------------------------------------------------

const optionalText = (max: number) =>
  z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string().max(max, `${max} caractères au plus.`)).transform((v) => v || null);

const optionalNumber = (opts: { int?: boolean; min: number; max: number; label: string }) =>
  z
    .preprocess((v) => {
      if (typeof v !== "string") return v;
      const text = v.replace(/\s/g, "").replace(",", ".");
      return text === "" ? null : Number(text);
    }, z.number({ error: `${opts.label} : nombre attendu.` }).nullable())
    .refine((n) => n === null || Number.isFinite(n), `${opts.label} : nombre attendu.`)
    .refine((n) => n === null || !opts.int || Number.isInteger(n), `${opts.label} : nombre entier attendu.`)
    .refine((n) => n === null || (n >= opts.min && n <= opts.max), `${opts.label} : entre ${opts.min} et ${opts.max}.`);

const optionalEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess((v) => (v === "" ? null : v), z.enum(values, { error: "Choix invalide." }).nullable());

export const FicheFormSchema = z.object({
  service: optionalEnum(SERVICE_KEYS as unknown as readonly [string, ...string[]]),
  surfaceM2: optionalNumber({ min: 1, max: 100_000, label: "Surface" }),
  rooms: optionalNumber({ int: true, min: 1, max: 1_000, label: "Pièces" }),
  quantity: optionalNumber({ int: true, min: 1, max: 100_000, label: "Quantité" }),
  soilingLevel: optionalEnum(SOILING_LEVELS),
  desiredDate: z.preprocess(
    (v) => (v === "" ? null : v),
    z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide.").nullable(),
  ),
  desiredDateText: optionalText(200),
  floor: optionalNumber({ int: true, min: -10, max: 300, label: "Étage" }),
  hasElevator: z.preprocess((v) => (v === "oui" ? true : v === "non" ? false : null), z.boolean().nullable()),
  addressRaw: optionalText(500),
  postcode: z.preprocess(
    (v) => (typeof v === "string" ? v.replace(/\s/g, "") : v),
    z.string().regex(/^(\d{5})?$/, "Code postal à 5 chiffres."),
  ).transform((v) => v || null),
  city: optionalText(100),
})
  // Un champ absent du formulaire n'est pas modifié ; un champ vidé est effacé.
  .partial();

export type FicheForm = z.infer<typeof FicheFormSchema>;

const LOCATION_KEYS = ["addressRaw", "postcode", "city"] as const;

/**
 * Enregistre la fiche de chiffrage. Les champs signalés manquants que la personne vient de
 * remplir sont retirés de la liste ; un lieu modifié efface le géocodage (il sera refait).
 */
export async function updateFiche(db: DbOrTx, user: Actor, leadId: unknown, form: FormData): Promise<ActionResult> {
  const lead = await editableLead(db, user, leadId);
  if (isResult(lead)) return lead;

  const parsed = FicheFormSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  const values = Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined)) as FicheForm;

  const locationChanged = LOCATION_KEYS.some((k) => k in values && (values[k] ?? null) !== (lead[k] ?? null));
  const merged = { ...lead, ...values, lat: locationChanged ? null : lead.lat };
  const missing = stillMissing(merged);
  const patch: LeadDetailsPatch = { ...values };
  if (missing.length !== lead.missingFields.length) patch.missingFields = missing;

  await updateLeadDetails(db, lead.id, patch, { actorType: "humain", actorId: user.id });
  return actionOk("Fiche enregistrée.");
}

// ---------------------------------------------------------------------------
// Note d'appel, assignation, relance du traitement
// ---------------------------------------------------------------------------

const NoteSchema = z.string().trim().min(1, "Écrivez la note.").max(5_000, "5 000 caractères au plus.");

export async function addNote(db: DbOrTx, user: Actor, leadId: unknown, note: unknown): Promise<ActionResult> {
  const lead = await editableLead(db, user, leadId);
  if (isResult(lead)) return lead;
  const parsed = NoteSchema.safeParse(note);
  if (!parsed.success) return actionError(parsed.error.issues[0]?.message ?? "Note invalide.", { note: parsed.error.issues[0]?.message ?? "" });
  await addLeadNote(db, lead.id, parsed.data, user.id);
  return actionOk("Note ajoutée.");
}

export async function assignLead(db: DbOrTx, user: Actor, leadId: unknown, assigneeId: unknown): Promise<ActionResult> {
  if (!can(user, "leads:assign")) return actionError("Seul le propriétaire peut assigner une demande.");
  const lead = await findAccessibleLead(db, user, leadId);
  if (!lead) return actionError(NOT_FOUND);

  let target: string | null = null;
  if (assigneeId !== "" && assigneeId !== null && assigneeId !== undefined) {
    const id = uuid.safeParse(assigneeId);
    if (!id.success) return actionError("Personne inconnue.");
    const [person] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, id.data), eq(users.active, true)))
      .limit(1);
    if (!person) return actionError("Cette personne n'existe pas ou n'est plus active.");
    target = person.id;
  }
  if (target === lead.assignedTo) return actionOk();
  await updateLeadDetails(db, lead.id, { assignedTo: target }, { actorType: "humain", actorId: user.id });
  return actionOk(target ? "Demande assignée." : "Demande désassignée.");
}

/** Identifiant de l'événement « lead reçu » d'une relance manuelle (unique à chaque clic). */
export function manualRelaunchEventId(leadId: string, now: Date): string {
  return `lead-recu-${leadId}-reprise-${now.getTime()}`;
}

/**
 * Renvoie la demande dans le circuit automatique (agent arrêté puis rallumé, erreur réglée…).
 * Écrit d'abord l'historique, puis émet « lead reçu » (la base reste la source de vérité).
 */
export async function relaunchProcessing(
  db: DbOrTx,
  user: Actor,
  leadId: unknown,
  deps: { emit: (leadId: string, eventId: string) => Promise<void>; now: () => Date },
): Promise<ActionResult> {
  if (!can(user, "agents:toggle")) return actionError("Seul le propriétaire peut relancer le traitement automatique.");
  const lead = await findAccessibleLead(db, user, leadId);
  if (!lead) return actionError(NOT_FOUND);
  if (!RELAUNCHABLE_STATUSES.includes(lead.status)) {
    return actionError(`Le traitement automatique ne concerne pas une demande « ${LEAD_STATUS_LABELS[lead.status]} ».`);
  }
  const now = deps.now();
  await recordLeadEvent(db, {
    leadId: lead.id,
    type: "retraitement",
    data: { motif: "manuel" },
    actorType: "humain",
    actorId: user.id,
  });
  try {
    await deps.emit(lead.id, manualRelaunchEventId(lead.id, now));
  } catch {
    return actionError("Le service d'automatisation ne répond pas : réessayez dans un instant.");
  }
  return actionOk("Traitement automatique relancé.");
}

export { LEAD_EVENT_TYPES };
