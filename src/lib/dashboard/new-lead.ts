/**
 * Saisie manuelle d'une demande (bouton « Nouvelle demande » du pipeline) : client qui appelle,
 * partenaire, copropriété, bouche-à-oreille. Droit `leads:create` (propriétaire et employé).
 *
 * Règles :
 * - même entrée que les formulaires : `ingestIncomingLead` (contact retrouvé par email puis
 *   téléphone, doublon ouvert signalé, `lastContactAt`, événement `recu`), référence source
 *   `manuel-<identifiant du formulaire>` : un double envoi renvoie la demande déjà créée ;
 * - l'agent 1 ne traite PAS ces demandes (`COLLECTE_SOURCES`) : aucun message automatique,
 *   une personne les suit. L'adresse est quand même localisée (zone, distance) ;
 * - consentement : seulement si la personne l'a donné (case cochée par l'équipe), avec le texte
 *   de la case du site et le canal `saisie_manuelle`. Rien n'est inventé ;
 * - l'origine décide si l'on peut appeler un particulier (`INBOUND_SOURCES`) : seule une demande
 *   faite par la personne elle-même (« Contact direct ») l'autorise ;
 * - un employé ne peut assigner la demande qu'à lui-même (sinon il ne la verrait plus) ;
 * - tout est écrit dans UNE transaction (demande, historique, assignation, note, statut).
 */
import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { geocodeLeadStep } from "@/agents/collecte/location";
import { leads, users } from "@/db/schema";
import type { Db } from "@/db/types";
import { can, type CurrentUser } from "@/lib/auth";
import {
  LEAD_EVENT_TYPES,
  addLeadNote,
  changeLeadStatus,
  ingestIncomingLead,
  recordLeadEvent,
  type IncomingLead,
  type KnownLeadFields,
} from "@/lib/crm";
import { MANUAL_LEAD_SOURCES, type ManualLeadSource } from "@/lib/domain";
import {
  FIELD_MESSAGES,
  collectFieldErrors,
  fail,
  isCatalogService,
  loadSiteConsentText,
  optionalField,
  parseBlock,
  parseClientType,
  parseDesiredDateValue,
  parseEmail,
  parseFloorValue,
  parseLine,
  parsePhone,
  parsePostcode,
  parseQuantityValue,
  parseServiceChoice,
  parseSoilingLevel,
  parseSurface,
  parseYesNo,
  rawField,
  requiredField,
} from "@/lib/forms";
import type { Geocoder } from "@/lib/geo";
import { actionError, type ActionFailure } from "./context";

type Actor = Pick<CurrentUser, "id" | "role">;

/** Statuts de départ proposés. */
export const MANUAL_INITIAL_STATUSES = ["nouveau", "qualifie"] as const;
export type ManualInitialStatus = (typeof MANUAL_INITIAL_STATUSES)[number];

/** Référence source d'une saisie manuelle (identifiant du formulaire affiché). */
export function manualSourceRef(submissionId: string): string {
  return `manuel-${submissionId}`;
}

const MESSAGES = {
  forbidden: "Vous n'avez pas le droit de saisir une demande.",
  expired: "Formulaire expiré : rechargez la page.",
  source: "Choisissez l'origine de la demande.",
  clientType: "Indiquez s'il s'agit d'un particulier ou d'un professionnel.",
  name: "Indiquez au moins un prénom, un nom ou le nom de la société.",
  company: "Indiquez le nom de la société (client professionnel).",
  contact: "Indiquez au moins un téléphone ou un email.",
  postcode: "Indiquez le code postal du lieu d'intervention.",
  service: "Choisissez une prestation (ou « Autre / je ne sais pas »).",
  status: "Choisissez le statut de départ.",
  assignee: "Choisissez une personne de l'équipe dans la liste.",
  inactiveAssignee: "Ce compte est désactivé : choisissez une autre personne.",
  fix: "Certains champs sont à corriger.",
} as const;

const choice =
  <T extends string>(values: readonly T[], message: string) =>
  (text: string): T | ReturnType<typeof fail> =>
    (values as readonly string[]).includes(text) ? (text as T) : fail(message);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Champs du formulaire (la date souhaitée dépend du jour : `now`). */
export function newLeadSchema(now: Date) {
  return z.object({
    submissionId: requiredField(MESSAGES.expired, (t) => (UUID_RE.test(t) ? t.toLowerCase() : fail(MESSAGES.expired))),
    source: requiredField(MESSAGES.source, choice<ManualLeadSource>(MANUAL_LEAD_SOURCES, MESSAGES.source)),
    sourceDetail: optionalField(parseLine(200, "Précision sur l'origine : 200 caractères au plus.")),
    clientType: requiredField(MESSAGES.clientType, (t) => {
      const parsed = parseClientType(t);
      return typeof parsed === "string" ? parsed : fail(MESSAGES.clientType);
    }),
    firstName: optionalField(parseLine(100, FIELD_MESSAGES.firstNameTooLong)),
    lastName: optionalField(parseLine(100, FIELD_MESSAGES.lastNameTooLong)),
    companyName: optionalField(parseLine(200, FIELD_MESSAGES.companyTooLong)),
    phone: optionalField(parsePhone),
    email: optionalField(parseEmail),
    address: optionalField(parseLine(300, FIELD_MESSAGES.addressTooLong)),
    postcode: requiredField(MESSAGES.postcode, parsePostcode),
    city: optionalField(parseLine(100, FIELD_MESSAGES.cityTooLong)),
    floor: optionalField(parseFloorValue),
    hasElevator: optionalField(parseYesNo),
    service: requiredField(MESSAGES.service, parseServiceChoice),
    surfaceM2: optionalField(parseSurface),
    quantity: optionalField(parseQuantityValue),
    soilingLevel: optionalField(parseSoilingLevel),
    desiredDate: optionalField(parseDesiredDateValue(now)),
    desiredDateText: optionalField(parseLine(200, "Disponibilités : 200 caractères au plus.")),
    notes: optionalField(parseBlock(5000, "Notes : 5 000 caractères au plus.")),
    consent: rawField().transform((v) => v === "on"),
    initialStatus: requiredField(MESSAGES.status, choice<ManualInitialStatus>(MANUAL_INITIAL_STATUSES, MESSAGES.status)),
    assignedTo: optionalField((t) => (UUID_RE.test(t) ? t.toLowerCase() : fail(MESSAGES.assignee))),
  });
}

export type NewLeadData = z.output<ReturnType<typeof newLeadSchema>>;
type NewLeadField = keyof NewLeadData;

const FIELDS = new Set<string>(Object.keys(newLeadSchema(new Date(0)).shape));
const isNewLeadField = (v: unknown): v is NewLeadField => typeof v === "string" && FIELDS.has(v);

/** Règles entre champs, sur les valeurs brutes (affichées avec les erreurs de chaque champ). */
const CrossSchema = z
  .object({
    clientType: rawField(),
    firstName: rawField(),
    lastName: rawField(),
    companyName: rawField(),
    phone: rawField(),
    email: rawField(),
  })
  .superRefine((raw, ctx) => {
    const filled = (v: string) => v.trim() !== "";
    if (!filled(raw.phone) && !filled(raw.email)) ctx.addIssue({ code: "custom", path: ["phone"], message: MESSAGES.contact });
    if (raw.clientType.trim() === "pro" && !filled(raw.companyName)) {
      ctx.addIssue({ code: "custom", path: ["companyName"], message: MESSAGES.company });
    } else if (!filled(raw.firstName) && !filled(raw.lastName) && !filled(raw.companyName)) {
      ctx.addIssue({ code: "custom", path: ["firstName"], message: MESSAGES.name });
    }
  });

export type NewLeadParseResult = { ok: true; data: NewLeadData } | { ok: false; fieldErrors: Partial<Record<NewLeadField, string>> };

export function parseNewLead(values: Record<string, unknown>, now: Date): NewLeadParseResult {
  const fields = newLeadSchema(now).safeParse(values);
  const cross = CrossSchema.safeParse(values);
  if (fields.success && cross.success) return { ok: true, data: fields.data };
  return { ok: false, fieldErrors: collectFieldErrors([fields, cross], isNewLeadField) };
}

/** Réponses conservées dans `leads.raw_payload` (trace de la saisie, sans les notes ni la case). */
function rawAnswers(values: Record<string, unknown>): Record<string, string> {
  const answers: Record<string, string> = {};
  for (const field of FIELDS) {
    if (field === "notes" || field === "consent" || field === "submissionId" || field === "assignedTo") continue;
    const value = values[field];
    if (typeof value === "string" && value.trim()) answers[field] = value.trim().slice(0, 5000);
  }
  return answers;
}

/** Demande entrante d'une saisie manuelle. Les champs remplis sont tous gardés (rien n'est masqué à l'écran). */
export function mapNewLeadToIncoming(
  data: NewLeadData,
  p: { receivedAt: Date; consentText: string; values: Record<string, unknown> },
): IncomingLead {
  const known: KnownLeadFields = {};
  if (isCatalogService(data.service)) known.service = data.service;
  if (data.surfaceM2 !== undefined) known.surfaceM2 = data.surfaceM2;
  if (data.quantity !== undefined) known.quantity = data.quantity;
  if (data.soilingLevel !== undefined) known.soilingLevel = data.soilingLevel;
  if (data.desiredDate !== undefined) known.desiredDate = data.desiredDate;
  if (data.desiredDateText !== undefined) known.desiredDateText = data.desiredDateText;
  if (data.floor !== undefined) known.floor = data.floor;
  if (data.hasElevator !== undefined && (data.floor === undefined || data.floor > 0)) known.hasElevator = data.hasElevator;

  return {
    source: data.source,
    sourceRef: manualSourceRef(data.submissionId),
    receivedAt: p.receivedAt,
    contact: {
      type: data.clientType,
      firstName: data.firstName ?? null,
      lastName: data.lastName ?? null,
      companyName: data.companyName ?? null,
      email: data.email ?? null,
      phone: data.phone ?? null,
      address: data.address ?? null,
      postcode: data.postcode,
      city: data.city ?? null,
    },
    consent: data.consent ? { text: p.consentText, channel: "saisie_manuelle", at: p.receivedAt } : null,
    answers: rawAnswers(p.values),
    known,
    message: null,
  };
}

export type NewLeadDeps = {
  db: Db;
  geocoder: Geocoder;
  now: () => Date;
  reportError: (error: unknown, context: Record<string, string>) => void;
};

/** Localisation de l'adresse : faite, introuvable, absente, déjà faite ou en échec (service indisponible). */
export type GeocodeOutcome = "ok" | "introuvable" | "absent" | "deja_fait" | "erreur" | null;

export type NewLeadResult =
  | {
      ok: true;
      leadId: string;
      /** false : double envoi, la demande existait déjà. */
      created: boolean;
      /** Demande encore ouverte du même client, s'il y en a une. */
      duplicateOf: string | null;
      geocode: GeocodeOutcome;
    }
  | ActionFailure;

/** Fiche de la demande créée, avec de quoi afficher le bandeau de confirmation. */
export function newLeadCreatedHref(r: { leadId: string; created: boolean; duplicateOf: string | null; geocode: GeocodeOutcome }): string {
  const params = new URLSearchParams({ nouvelle: r.created ? "1" : "existante" });
  if (r.duplicateOf) params.set("doublon", r.duplicateOf);
  if (r.geocode) params.set("lieu", r.geocode);
  return `/leads/${r.leadId}?${params.toString()}`;
}

/** Origines proposées, avec ce qu'elles impliquent. */
export const MANUAL_SOURCE_OPTIONS: ReadonlyArray<{ value: ManualLeadSource; label: string; description: string }> = [
  {
    value: "direct",
    label: "Contact direct",
    description: "La personne a elle-même demandé un devis : appel, email, passage, recommandation d'un proche.",
  },
  {
    value: "partenaire",
    label: "Partenaire",
    description: "Transmise par un partenaire (agence, apporteur d'affaires) : la personne ne nous a pas contactés elle-même.",
  },
  { value: "copro", label: "Copropriété", description: "Syndic, conseil syndical ou gestionnaire d'immeuble." },
  { value: "autre", label: "Autre", description: "Toute autre origine." },
];

function formValues(form: FormData): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of form.entries()) if (typeof value === "string") out[key] = value.slice(0, 10_000);
  return out;
}

export async function createManualLead(deps: NewLeadDeps, actor: Actor, form: FormData): Promise<NewLeadResult> {
  if (!can(actor, "leads:create")) return actionError(MESSAGES.forbidden);
  const now = deps.now();
  const values = formValues(form);
  const parsed = parseNewLead(values, now);
  if (!parsed.ok) return actionError(MESSAGES.fix, parsed.fieldErrors as Record<string, string>);
  const data = parsed.data;
  const { db } = deps;

  // Double envoi (clic répété, réseau lent) : la demande de ce formulaire existe déjà.
  const sourceRef = manualSourceRef(data.submissionId);
  const [existing] = await db.select({ id: leads.id }).from(leads).where(eq(leads.sourceRef, sourceRef)).limit(1);
  if (existing) return { ok: true, leadId: existing.id, created: false, duplicateOf: null, geocode: null };

  // Un employé ne peut assigner qu'à lui-même : sinon il perdrait l'accès à la demande créée.
  const assignee = can(actor, "leads:assign") ? (data.assignedTo ?? actor.id) : actor.id;
  const [person] = await db.select({ active: users.active }).from(users).where(eq(users.id, assignee)).limit(1);
  if (!person) return actionError(MESSAGES.fix, { assignedTo: MESSAGES.assignee });
  if (!person.active) return actionError(MESSAGES.fix, { assignedTo: MESSAGES.inactiveAssignee });

  const consentText = data.consent ? await loadSiteConsentText(db) : "";
  const incoming = mapNewLeadToIncoming(data, { receivedAt: now, consentText, values });

  const outcome = await db.transaction(async (tx) => {
    // PgTransaction hérite de PgDatabase : la transaction interne de l'ingestion devient un point de sauvegarde.
    const result = await ingestIncomingLead(tx as unknown as Db, incoming);
    if (!result.created) return { leadId: result.lead.id, created: false, duplicateOf: null };
    const leadId = result.lead.id;
    await recordLeadEvent(tx, {
      leadId,
      type: LEAD_EVENT_TYPES.saisieManuelle,
      actorType: "humain",
      actorId: actor.id,
      data: { origine: data.source, ...(data.sourceDetail ? { precision: data.sourceDetail } : {}), consentement: data.consent },
    });
    await tx.update(leads).set({ assignedTo: assignee }).where(eq(leads.id, leadId));
    if (data.notes) await addLeadNote(tx, leadId, data.notes, actor.id);
    if (data.initialStatus === "qualifie") {
      await changeLeadStatus(tx, { leadId, to: "qualifie", actorType: "humain", actorId: actor.id, now });
    }
    return { leadId, created: true, duplicateOf: result.openDuplicateOf?.id ?? null };
  });

  if (!outcome.created) return { ok: true, ...outcome, geocode: null };

  // Localisation (zone, distance) hors transaction : un service indisponible ne bloque pas la saisie.
  let geocode: GeocodeOutcome;
  try {
    geocode = (await geocodeLeadStep({ db, geocoder: deps.geocoder }, outcome.leadId, { actorType: "systeme" })).status;
  } catch (err) {
    deps.reportError(err, { source: "saisie-manuelle", etape: "geocodage" });
    geocode = "erreur";
  }
  return { ok: true, ...outcome, geocode };
}
