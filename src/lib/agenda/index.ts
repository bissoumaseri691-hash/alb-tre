/**
 * Agenda de l'équipe (demande du dirigeant, 7 décembre 2026) : visites chez le client, rappels
 * téléphoniques, rendez-vous et absences, plus les interventions déjà planifiées (`jobs`).
 *
 * But : que le dirigeant, l'équipe et les assistants à distance voient les MÊMES créneaux et ne
 * réservent pas deux fois la même personne. Un créneau qui chevauche un autre rendez-vous ou une
 * intervention de la même personne est refusé tant que l'on n'a pas confirmé « enregistrer
 * quand même » ; deux enregistrements simultanés pour la même personne sont sérialisés par un
 * verrou consultatif.
 *
 * Accès : `agenda:manage` (propriétaire et employés) pour voir tout l'agenda ; un employé ne
 * modifie que les rendez-vous qu'il a notés ou qu'il assure. Le lien vers une demande n'est
 * montré qu'à qui peut ouvrir la demande.
 *
 * Les agents IA ne font que LIRE l'agenda (décision du dirigeant) : `hasUpcomingAppointment`
 * suspend les relances d'un client qui a un rendez-vous prévu ; aucun créneau n'est proposé
 * à un client par l'IA.
 */
import { and, asc, desc, eq, gt, inArray, lt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { appointments, contacts, jobs, leads, quotes, users, type Appointment, type User } from "@/db/schema";
import type { Db, DbOrTx } from "@/db/types";
import { can, canAccessLead } from "@/lib/auth/roles";
import type { CurrentUser } from "@/lib/auth/types";
import { recordLeadEvent } from "@/lib/crm/events";
import { isUuid, lockKeys } from "@/lib/crm/utils";
import { APPOINTMENT_KINDS, type AppointmentKind, type AppointmentStatus, type JobStatus } from "@/lib/domain";
import { canAccessJob } from "@/lib/jobs";
import { wallClockIn, zonedWallTimeToInstant } from "@/lib/messaging/channel";
import { getSetting } from "@/lib/settings";

type Actor = Pick<CurrentUser, "id" | "role">;

export class AgendaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgendaError";
  }
}

export const APPOINTMENT_KIND_LABELS: Record<AppointmentKind, string> = {
  visite: "Visite chez le client",
  appel: "Rappel téléphonique",
  rendez_vous: "Rendez-vous",
  indisponible: "Indisponible",
};

export const APPOINTMENT_STATUS_LABELS: Record<AppointmentStatus, string> = { prevu: "Prévu", fait: "Fait", annule: "Annulé" };

export const APPOINTMENT_EVENT_TYPES = { planifie: "rdv_planifie", modifie: "rdv_modifie", annule: "rdv_annule" } as const;

/** Un créneau tient dans une journée (une absence de plusieurs jours : un créneau par jour). */
export const APPOINTMENT_MAX_MINUTES = 24 * 60;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

// ---------------------------------------------------------------------------
// Dates (fonctions pures, testées)
// ---------------------------------------------------------------------------

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function dateParts(dateKey: string): { year: number; month: number; day: number } | null {
  const m = DATE_RE.exec(dateKey);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return { year, month, day };
}

function dateKeyOfUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** « AAAA-MM-JJ » du jour de `instant` dans le fuseau. */
export function localDateKey(instant: Date, timeZone: string): string {
  const w = wallClockIn(instant, timeZone);
  return `${w.year}-${String(w.month).padStart(2, "0")}-${String(w.day).padStart(2, "0")}`;
}

/** `dateKey` décalé de `days` jours (calendrier, sans fuseau). */
export function addDays(dateKey: string, days: number): string {
  const p = dateParts(dateKey);
  if (!p) throw new AgendaError("Date invalide.");
  return dateKeyOfUtc(new Date(Date.UTC(p.year, p.month - 1, p.day) + days * DAY_MS));
}

/** Lundi de la semaine qui contient ce jour. */
export function mondayOf(dateKey: string): string {
  const p = dateParts(dateKey);
  if (!p) throw new AgendaError("Date invalide.");
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay(); // 0 = dimanche
  return addDays(dateKey, weekday === 0 ? -6 : 1 - weekday);
}

/** Vrai si la chaîne est une date du calendrier « AAAA-MM-JJ ». */
export function isDateKey(value: unknown): value is string {
  return typeof value === "string" && dateParts(value) !== null;
}

/** Instant de minuit (heure murale) de ce jour dans le fuseau. */
export function startOfLocalDay(dateKey: string, timeZone: string): Date {
  const p = dateParts(dateKey);
  if (!p) throw new AgendaError("Date invalide.");
  return zonedWallTimeToInstant({ ...p, hour: 0, minute: 0 }, timeZone);
}

/** Semaine du lundi `monday` : bornes [lundi 0 h, lundi suivant 0 h) et les 7 jours. */
export function weekRange(monday: string, timeZone: string): { from: Date; to: Date; days: string[] } {
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  return { from: startOfLocalDay(monday, timeZone), to: startOfLocalDay(addDays(monday, 7), timeZone), days };
}

export type SlotInput = { date: string; start: string; end: string };
export type SlotField = "date" | "debut" | "fin";

/** Créneau saisi (jour et heures murales dans le fuseau de l'entreprise) → instants. */
export function parseSlot(input: SlotInput, timeZone: string): { startsAt: Date; endsAt: Date } | { error: string; field: SlotField } {
  const day = dateParts(input.date);
  if (!day) return { error: "Choisissez le jour du rendez-vous.", field: "date" };
  const s = TIME_RE.exec(input.start);
  if (!s) return { error: "Heure de début attendue (HH:MM).", field: "debut" };
  const e = TIME_RE.exec(input.end);
  if (!e) return { error: "Heure de fin attendue (HH:MM).", field: "fin" };
  const startMinutes = Number(s[1]) * 60 + Number(s[2]);
  const endMinutes = Number(e[1]) * 60 + Number(e[2]);
  if (endMinutes <= startMinutes) return { error: "L'heure de fin doit être après l'heure de début.", field: "fin" };
  return {
    startsAt: zonedWallTimeToInstant({ ...day, hour: Number(s[1]), minute: Number(s[2]) }, timeZone),
    endsAt: zonedWallTimeToInstant({ ...day, hour: Number(e[1]), minute: Number(e[2]) }, timeZone),
  };
}

/** Deux créneaux [début, fin) se chevauchent (se toucher bout à bout n'est pas un chevauchement). */
export function overlaps(a: { startsAt: Date; endsAt: Date }, b: { startsAt: Date; endsAt: Date }): boolean {
  return a.startsAt.getTime() < b.endsAt.getTime() && b.startsAt.getTime() < a.endsAt.getTime();
}

// ---------------------------------------------------------------------------
// Saisie
// ---------------------------------------------------------------------------

const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .nullable()
    .transform((v) => (v ? v : null));

export const AppointmentInputSchema = z
  .object({
    kind: z.enum(APPOINTMENT_KINDS, "Choisissez le type de rendez-vous."),
    title: z.string().trim().min(1, "Donnez un titre au rendez-vous.").max(120, "Titre trop long (120 caractères au plus)."),
    startsAt: z.date(),
    endsAt: z.date(),
    assigneeId: z.string().refine(isUuid, "Choisissez la personne qui assure le rendez-vous."),
    leadId: z.string().refine(isUuid, "Demande introuvable.").nullable().default(null),
    place: optionalText(120, "Lieu trop long (120 caractères au plus).").default(null),
    notes: optionalText(1000, "Note trop longue (1 000 caractères au plus).").default(null),
  })
  .refine((v) => v.endsAt.getTime() > v.startsAt.getTime(), { message: "L'heure de fin doit être après l'heure de début.", path: ["fin"] })
  .refine((v) => v.endsAt.getTime() - v.startsAt.getTime() <= APPOINTMENT_MAX_MINUTES * MINUTE_MS, {
    message: "Un rendez-vous tient dans une journée.",
    path: ["fin"],
  });
export type AppointmentInput = z.input<typeof AppointmentInputSchema>;
type ParsedInput = z.output<typeof AppointmentInputSchema>;

function parseInput(input: AppointmentInput): ParsedInput {
  const parsed = AppointmentInputSchema.safeParse(input);
  if (!parsed.success) throw new AgendaError(parsed.error.issues[0]?.message ?? "Rendez-vous invalide.");
  return parsed.data;
}

/** Le propriétaire modifie tout ; un employé, les rendez-vous qu'il a notés ou qu'il assure. */
export function canManageAppointment(actor: Actor, row: Pick<Appointment, "createdBy" | "assigneeId">): boolean {
  if (!can(actor, "agenda:manage")) return false;
  if (can(actor, "leads:view_all")) return true;
  return row.createdBy === actor.id || row.assigneeId === actor.id;
}

export function personName(user: Pick<User, "fullName" | "email">): string {
  return user.fullName?.trim() || user.email.split("@")[0];
}

/** Équipe active (pour choisir qui assure un rendez-vous et filtrer l'agenda). */
export async function listTeam(db: DbOrTx): Promise<Array<{ id: string; name: string }>> {
  const rows = await db.select({ id: users.id, fullName: users.fullName, email: users.email }).from(users).where(eq(users.active, true));
  return rows.map((u) => ({ id: u.id, name: personName(u) })).sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

// ---------------------------------------------------------------------------
// Chevauchements
// ---------------------------------------------------------------------------

export type AgendaConflict = { source: "rdv" | "intervention"; id: string; label: string; startsAt: Date; endsAt: Date };

type ScheduledJob = { id: string; leadId: string; team: string[]; status: JobStatus; startsAt: Date; endsAt: Date; firstName: string | null; city: string | null; assignedTo: string | null };

/** Interventions planifiées ou en cours qui chevauchent [from, to), éventuellement d'une personne. */
async function scheduledJobs(db: DbOrTx, p: { from: Date; to: Date; userId?: string | null }): Promise<ScheduledJob[]> {
  const { dureeParDefautMinutes } = await getSetting(db, "interventions");
  // Une intervention dure au plus une journée : on cherche celles qui commencent la veille au plus tôt.
  const rows = await db
    .select({
      id: jobs.id,
      leadId: jobs.leadId,
      team: jobs.team,
      status: jobs.status,
      scheduledAt: jobs.scheduledAt,
      estimatedMinutes: quotes.estimatedMinutes,
      firstName: contacts.firstName,
      city: leads.city,
      assignedTo: leads.assignedTo,
    })
    .from(jobs)
    .innerJoin(leads, eq(leads.id, jobs.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .leftJoin(quotes, eq(quotes.id, jobs.quoteId))
    .where(
      and(
        inArray(jobs.status, ["planifie", "en_cours"]),
        lt(jobs.scheduledAt, p.to),
        gt(jobs.scheduledAt, new Date(p.from.getTime() - DAY_MS)),
        p.userId ? sql`${jobs.team} @> ${JSON.stringify([p.userId])}::jsonb` : undefined,
      ),
    )
    .orderBy(asc(jobs.scheduledAt));
  return rows.flatMap((r) => {
    if (!r.scheduledAt) return [];
    const minutes = r.estimatedMinutes && r.estimatedMinutes > 0 ? Math.min(r.estimatedMinutes, APPOINTMENT_MAX_MINUTES) : dureeParDefautMinutes;
    const slot = { startsAt: r.scheduledAt, endsAt: new Date(r.scheduledAt.getTime() + minutes * MINUTE_MS) };
    if (!overlaps(slot, { startsAt: p.from, endsAt: p.to })) return [];
    return [{ id: r.id, leadId: r.leadId, team: r.team, status: r.status, ...slot, firstName: r.firstName, city: r.city, assignedTo: r.assignedTo }];
  });
}

/** Rendez-vous (non annulés) et interventions de cette personne qui chevauchent le créneau. */
export async function findConflicts(
  db: DbOrTx,
  p: { assigneeId: string; startsAt: Date; endsAt: Date; excludeId?: string },
): Promise<AgendaConflict[]> {
  const rdv = await db
    .select({ id: appointments.id, kind: appointments.kind, title: appointments.title, startsAt: appointments.startsAt, endsAt: appointments.endsAt })
    .from(appointments)
    .where(
      and(
        eq(appointments.assigneeId, p.assigneeId),
        ne(appointments.status, "annule"),
        lt(appointments.startsAt, p.endsAt),
        gt(appointments.endsAt, p.startsAt),
        p.excludeId ? ne(appointments.id, p.excludeId) : undefined,
      ),
    )
    .orderBy(asc(appointments.startsAt));
  const work = await scheduledJobs(db, { from: p.startsAt, to: p.endsAt, userId: p.assigneeId });
  const conflicts: AgendaConflict[] = [
    ...rdv.map((r) => ({ source: "rdv" as const, id: r.id, label: `${APPOINTMENT_KIND_LABELS[r.kind]} : ${r.title}`, startsAt: r.startsAt, endsAt: r.endsAt })),
    ...work.map((j) => ({ source: "intervention" as const, id: j.id, label: "Intervention", startsAt: j.startsAt, endsAt: j.endsAt })),
  ];
  return conflicts.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

// ---------------------------------------------------------------------------
// Écriture
// ---------------------------------------------------------------------------

export type SaveResult = { kind: "ok"; appointment: Appointment } | { kind: "conflicts"; conflicts: AgendaConflict[] };

/** Sérialise les enregistrements d'une même personne (deux assistants sur le même créneau). */
function lockAgenda(tx: DbOrTx, assigneeIds: string[]): Promise<void> {
  return lockKeys(
    tx,
    assigneeIds.map((id) => `agenda:${id}`),
  );
}

async function assertAssignee(tx: DbOrTx, assigneeId: string): Promise<void> {
  const [person] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, assigneeId), eq(users.active, true))).limit(1);
  if (!person) throw new AgendaError("La personne choisie n'existe pas ou n'est plus active.");
}

async function assertLead(tx: DbOrTx, actor: Actor, leadId: string): Promise<void> {
  const [lead] = await tx.select({ id: leads.id, assignedTo: leads.assignedTo }).from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!lead || !canAccessLead(actor, lead)) throw new AgendaError("Demande introuvable.");
}

export async function createAppointment(db: Db, actor: Actor, input: AppointmentInput, opts: { force?: boolean; now?: Date } = {}): Promise<SaveResult> {
  if (!can(actor, "agenda:manage")) throw new AgendaError("Accès refusé.");
  const data = parseInput(input);
  const now = opts.now ?? new Date();
  return db.transaction(async (tx) => {
    await lockAgenda(tx, [data.assigneeId]);
    await assertAssignee(tx, data.assigneeId);
    if (data.leadId) await assertLead(tx, actor, data.leadId);
    const conflicts = await findConflicts(tx, data);
    if (conflicts.length > 0 && !opts.force) return { kind: "conflicts", conflicts };
    const [row] = await tx
      .insert(appointments)
      .values({ ...data, status: "prevu", createdBy: actor.id, createdAt: now, updatedAt: now })
      .returning();
    if (row.leadId) {
      await recordLeadEvent(tx, {
        leadId: row.leadId,
        type: APPOINTMENT_EVENT_TYPES.planifie,
        data: { appointmentId: row.id, type: row.kind, date: row.startsAt.toISOString(), chevauchement: conflicts.length > 0 },
        actorType: "humain",
        actorId: actor.id,
      });
    }
    return { kind: "ok", appointment: row };
  });
}

async function lockAppointment(tx: DbOrTx, actor: Actor, id: string): Promise<Appointment> {
  if (!isUuid(id)) throw new AgendaError("Rendez-vous introuvable.");
  const [row] = await tx.select().from(appointments).where(eq(appointments.id, id)).limit(1).for("update");
  if (!row) throw new AgendaError("Rendez-vous introuvable.");
  if (!canManageAppointment(actor, row)) throw new AgendaError("Seuls la personne qui l'a noté, celle qui l'assure et le propriétaire peuvent modifier ce rendez-vous.");
  return row;
}

/** Déplace ou modifie un rendez-vous prévu ; la demande liée ne change pas. */
export async function updateAppointment(
  db: Db,
  actor: Actor,
  id: string,
  input: Omit<AppointmentInput, "leadId">,
  opts: { force?: boolean; now?: Date } = {},
): Promise<SaveResult> {
  const now = opts.now ?? new Date();
  return db.transaction(async (tx) => {
    const current = await lockAppointment(tx, actor, id);
    if (current.status !== "prevu") throw new AgendaError("Seul un rendez-vous prévu se modifie.");
    const data = parseInput({ ...input, leadId: current.leadId });
    await lockAgenda(tx, [data.assigneeId]);
    await assertAssignee(tx, data.assigneeId);
    const conflicts = await findConflicts(tx, { ...data, excludeId: current.id });
    if (conflicts.length > 0 && !opts.force) return { kind: "conflicts", conflicts };
    const [row] = await tx
      .update(appointments)
      .set({ kind: data.kind, title: data.title, startsAt: data.startsAt, endsAt: data.endsAt, assigneeId: data.assigneeId, place: data.place, notes: data.notes, updatedAt: now })
      .where(eq(appointments.id, current.id))
      .returning();
    const moved = current.startsAt.getTime() !== row.startsAt.getTime() || current.assigneeId !== row.assigneeId;
    if (row.leadId && moved) {
      await recordLeadEvent(tx, {
        leadId: row.leadId,
        type: APPOINTMENT_EVENT_TYPES.modifie,
        data: { appointmentId: row.id, type: row.kind, date: row.startsAt.toISOString(), avant: current.startsAt.toISOString() },
        actorType: "humain",
        actorId: actor.id,
      });
    }
    return { kind: "ok", appointment: row };
  });
}

/** Marque un rendez-vous prévu comme fait, ou l'annule (le créneau se libère). */
export async function setAppointmentStatus(db: Db, actor: Actor, id: string, status: "fait" | "annule", now: Date = new Date()): Promise<void> {
  await db.transaction(async (tx) => {
    const current = await lockAppointment(tx, actor, id);
    if (current.status !== "prevu") throw new AgendaError("Ce rendez-vous n'est plus prévu.");
    await tx.update(appointments).set({ status, updatedAt: now }).where(eq(appointments.id, current.id));
    if (status === "annule" && current.leadId) {
      await recordLeadEvent(tx, {
        leadId: current.leadId,
        type: APPOINTMENT_EVENT_TYPES.annule,
        data: { appointmentId: current.id, type: current.kind, date: current.startsAt.toISOString() },
        actorType: "humain",
        actorId: actor.id,
      });
    }
  });
}

// ---------------------------------------------------------------------------
// Lecture
// ---------------------------------------------------------------------------

export type AgendaItem = {
  key: string;
  source: "rdv" | "intervention";
  id: string;
  kind: AppointmentKind | "intervention";
  kindLabel: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  status: AppointmentStatus | JobStatus;
  people: Array<{ id: string; name: string }>;
  place: string | null;
  notes: string | null;
  /** Fiche du rendez-vous ou de l'intervention ; null si la personne n'y a pas accès. */
  href: string | null;
  /** Fiche de la demande liée, seulement si la personne peut l'ouvrir. */
  leadHref: string | null;
  /** Prénom du client, seulement si la personne peut ouvrir la demande. */
  firstName: string | null;
  canEdit: boolean;
};

/** Agenda de [from, to) : rendez-vous non annulés et interventions, triés par heure. */
export async function listAgenda(db: DbOrTx, actor: Actor, p: { from: Date; to: Date; assigneeId?: string | null }): Promise<AgendaItem[]> {
  const rdv = await db
    .select({ appt: appointments, firstName: contacts.firstName, leadAssignedTo: leads.assignedTo, fullName: users.fullName, email: users.email })
    .from(appointments)
    .innerJoin(users, eq(users.id, appointments.assigneeId))
    .leftJoin(leads, eq(leads.id, appointments.leadId))
    .leftJoin(contacts, eq(contacts.id, leads.contactId))
    .where(
      and(
        ne(appointments.status, "annule"),
        lt(appointments.startsAt, p.to),
        gt(appointments.endsAt, p.from),
        p.assigneeId ? eq(appointments.assigneeId, p.assigneeId) : undefined,
      ),
    )
    .orderBy(asc(appointments.startsAt));
  const work = await scheduledJobs(db, { from: p.from, to: p.to, userId: p.assigneeId });
  const team = new Map((await listTeamAll(db)).map((u) => [u.id, u.name]));

  const items: AgendaItem[] = [
    ...rdv.map(({ appt, firstName, leadAssignedTo, fullName, email }) => {
      const leadVisible = appt.leadId !== null && canAccessLead(actor, { assignedTo: leadAssignedTo });
      return {
        key: `rdv:${appt.id}`,
        source: "rdv" as const,
        id: appt.id,
        kind: appt.kind,
        kindLabel: APPOINTMENT_KIND_LABELS[appt.kind],
        title: appt.title,
        startsAt: appt.startsAt,
        endsAt: appt.endsAt,
        status: appt.status,
        people: [{ id: appt.assigneeId, name: personName({ fullName, email }) }],
        place: appt.place,
        notes: appt.notes,
        href: `/agenda/${appt.id}`,
        leadHref: leadVisible ? `/leads/${appt.leadId}` : null,
        firstName: leadVisible ? firstName : null,
        canEdit: canManageAppointment(actor, appt),
      };
    }),
    ...work.map((job) => {
      const visible = canAccessJob(actor, job, { assignedTo: job.assignedTo });
      const leadVisible = canAccessLead(actor, { assignedTo: job.assignedTo });
      return {
        key: `job:${job.id}`,
        source: "intervention" as const,
        id: job.id,
        kind: "intervention" as const,
        kindLabel: "Intervention",
        title: "Intervention",
        startsAt: job.startsAt,
        endsAt: job.endsAt,
        status: job.status,
        people: job.team.map((id) => ({ id, name: team.get(id) ?? "Ancien membre" })),
        place: job.city,
        notes: null,
        href: visible ? `/interventions/${job.id}` : null,
        leadHref: leadVisible ? `/leads/${job.leadId}` : null,
        firstName: leadVisible ? job.firstName : null,
        canEdit: false,
      };
    }),
  ];
  return items.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.key.localeCompare(b.key));
}

/** Toute l'équipe, anciens membres compris (noms des interventions passées). */
async function listTeamAll(db: DbOrTx): Promise<Array<{ id: string; name: string }>> {
  const rows = await db.select({ id: users.id, fullName: users.fullName, email: users.email }).from(users);
  return rows.map((u) => ({ id: u.id, name: personName(u) }));
}

/** Rendez-vous d'un rendez-vous précis, avec ce qu'il faut pour l'afficher et le modifier. */
export async function getAppointment(db: DbOrTx, actor: Actor, id: string) {
  if (!isUuid(id) || !can(actor, "agenda:manage")) return null;
  const [row] = await db
    .select({ appt: appointments, firstName: contacts.firstName, leadAssignedTo: leads.assignedTo, fullName: users.fullName, email: users.email })
    .from(appointments)
    .innerJoin(users, eq(users.id, appointments.assigneeId))
    .leftJoin(leads, eq(leads.id, appointments.leadId))
    .leftJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(appointments.id, id))
    .limit(1);
  if (!row) return null;
  const leadVisible = row.appt.leadId !== null && canAccessLead(actor, { assignedTo: row.leadAssignedTo });
  return {
    appointment: row.appt,
    assigneeName: personName({ fullName: row.fullName, email: row.email }),
    leadHref: leadVisible ? `/leads/${row.appt.leadId}` : null,
    firstName: leadVisible ? row.firstName : null,
    canEdit: canManageAppointment(actor, row.appt),
  };
}

/** Rendez-vous d'une demande (fiche lead), du plus récent au plus ancien. */
export async function listLeadAppointments(db: DbOrTx, leadId: string): Promise<Array<Appointment & { assigneeName: string }>> {
  if (!isUuid(leadId)) return [];
  const rows = await db
    .select({ appt: appointments, fullName: users.fullName, email: users.email })
    .from(appointments)
    .innerJoin(users, eq(users.id, appointments.assigneeId))
    .where(eq(appointments.leadId, leadId))
    .orderBy(desc(appointments.startsAt))
    .limit(50);
  return rows.map((r) => ({ ...r.appt, assigneeName: personName(r) }));
}

/** Lecture pour les agents : la demande a-t-elle un rendez-vous prévu qui n'est pas encore passé ? */
export async function hasUpcomingAppointment(db: DbOrTx, leadId: string, now: Date): Promise<boolean> {
  const [row] = await db
    .select({ id: appointments.id })
    .from(appointments)
    .where(and(eq(appointments.leadId, leadId), eq(appointments.status, "prevu"), gt(appointments.endsAt, now)))
    .limit(1);
  return Boolean(row);
}
