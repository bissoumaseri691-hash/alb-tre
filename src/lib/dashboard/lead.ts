import "server-only";
import { asc } from "drizzle-orm";
import { users, type Appointment, type Contact, type Job, type Lead } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { can, canEditLead, type CurrentUser } from "@/lib/auth";
import { allowedNextStatuses, getLeadDetail } from "@/lib/crm";
import { COLLECTE_SOURCES, type LeadStatus } from "@/lib/domain";
import { maskRecipient } from "@/lib/messaging";
import { summarizeContactData, type ContactDataSummary } from "@/lib/rgpd";
import { callPolicy, describeEvent, stillMissing, RELAUNCHABLE_STATUSES, type CallPolicy, type EventView } from "./lead-model";
import { findAccessibleLead } from "./context";
import { loadOtherLeads, type OtherLeadView } from "./contacts";
import { toQuoteView, type QuoteView } from "./quote-view";
import { listLeadJobs } from "@/lib/jobs";
import { listLeadAppointments, listTeam, localDateKey } from "@/lib/agenda";
import { getSetting } from "@/lib/settings";

export type MessageView = {
  id: string;
  direction: string;
  channel: string;
  status: string;
  statusDetail: string | null;
  subject: string | null;
  content: string;
  recipientMasked: string;
  templateKey: string | null;
  at: Date;
};

export type LeadView = {
  lead: Lead;
  contact: Contact;
  assigneeName: string | null;
  call: CallPolicy;
  missing: string[];
  /** Résumé rédigé par l'IA (extraction), s'il existe. */
  aiSummary: string | null;
  messages: MessageView[];
  events: EventView[];
  quotesCount: number;
  /** Devis le plus récent (versions précédentes comptées dans `quotesCount`). */
  latestQuote: QuoteView | null;
  /** Valider, modifier ou refuser un devis (propriétaire). */
  canDecideQuotes: boolean;
  /** Interventions de la demande (la plus récente d'abord). */
  jobs: Array<{ id: string; scheduledAt: Date | null; status: Job["status"] }>;
  /** Planifier une intervention : `jobs:manage` et droit de modifier la demande. */
  canPlanJobs: boolean;
  /** Rendez-vous de l'agenda liés à la demande (le plus récent d'abord). */
  appointments: Array<Pick<Appointment, "id" | "kind" | "title" | "startsAt" | "endsAt" | "status"> & { assigneeName: string }>;
  /** Noter un rendez-vous pour cette demande : `agenda:manage` et droit de modifier la demande. */
  canBook: boolean;
  /** Équipe active (personne qui assure le rendez-vous) ; vide si `canBook` est faux. */
  team: Array<{ id: string; name: string }>;
  /** Jour proposé (aujourd'hui, fuseau de l'entreprise) et personne proposée pour un rendez-vous. */
  booking: { date: string; assigneeId: string };
  canEdit: boolean;
  canAssign: boolean;
  canRelaunch: boolean;
  targets: LeadStatus[];
  /** Personnes actives (menu d'assignation, propriétaire uniquement). */
  assignees: Array<{ id: string; name: string }>;
  /** Export et suppression RGPD (propriétaire) : ce que la suppression effacerait ; `null` sinon. */
  rgpd: ContactDataSummary | null;
  /** Autres demandes du même contact visibles par l'utilisateur (employé : les siennes). */
  otherLeads: OtherLeadView[];
};

function aiSummaryOf(extracted: unknown): string | null {
  if (!extracted || typeof extracted !== "object") return null;
  const resume = (extracted as Record<string, unknown>).resume;
  return typeof resume === "string" && resume.trim() ? resume.trim() : null;
}

/**
 * Tout ce qu'affiche la fiche lead, pour un utilisateur VÉRIFIÉ ; `null` si la demande
 * n'existe pas ou ne lui est pas accessible (même réponse : on ne révèle rien).
 * Les destinataires des messages sont masqués.
 */
export async function loadLeadView(
  db: DbOrTx,
  user: Pick<CurrentUser, "id" | "role">,
  leadId: unknown,
): Promise<LeadView | null> {
  const accessible = await findAccessibleLead(db, user, leadId);
  if (!accessible) return null;
  const [detail, people, rgpd, otherLeads] = await Promise.all([
    getLeadDetail(db, accessible.id),
    db
      .select({ id: users.id, fullName: users.fullName, email: users.email, active: users.active })
      .from(users)
      .orderBy(asc(users.fullName), asc(users.email)),
    can(user, "contacts:rgpd") ? summarizeContactData(db, accessible.contactId) : Promise.resolve(null),
    loadOtherLeads(db, user, accessible),
  ]);
  if (!detail) return null;
  const { lead, contact } = detail;
  const names = new Map(people.map((p) => [p.id, p.fullName?.trim() || p.email]));
  const canEdit = canEditLead(user, lead);

  return {
    lead,
    contact,
    assigneeName: lead.assignedTo ? (names.get(lead.assignedTo) ?? null) : null,
    call: callPolicy(lead, contact),
    missing: stillMissing(lead),
    aiSummary: aiSummaryOf(lead.extracted),
    messages: detail.messages.map((m) => ({
      id: m.id,
      direction: m.direction,
      channel: m.channel,
      status: m.status,
      statusDetail: m.statusDetail,
      subject: m.subject,
      content: m.content,
      recipientMasked: maskRecipient(m.channel, m.recipient),
      templateKey: m.templateKey,
      at: m.sentAt ?? m.createdAt,
    })),
    events: detail.events.map((e) => describeEvent(e, names)),
    quotesCount: detail.quotes.length,
    latestQuote: detail.quotes[0] ? toQuoteView(detail.quotes[0]) : null,
    canEdit,
    canAssign: can(user, "leads:assign"),
    canDecideQuotes: can(user, "approvals:decide"),
    jobs: (await listLeadJobs(db, lead.id)).map((j) => ({ id: j.id, scheduledAt: j.scheduledAt, status: j.status })),
    canPlanJobs: canEdit && can(user, "jobs:manage"),
    appointments: (await listLeadAppointments(db, lead.id)).map((a) => ({
      id: a.id,
      kind: a.kind,
      title: a.title,
      startsAt: a.startsAt,
      endsAt: a.endsAt,
      status: a.status,
      assigneeName: a.assigneeName,
    })),
    canBook: canEdit && can(user, "agenda:manage"),
    team: canEdit && can(user, "agenda:manage") ? await listTeam(db) : [],
    booking: { date: localDateKey(new Date(), (await getSetting(db, "horaires")).fuseau), assigneeId: lead.assignedTo ?? user.id },
    // L'agent 1 ne traite que les demandes des formulaires : rien à relancer pour une saisie manuelle.
    canRelaunch: can(user, "agents:toggle") && COLLECTE_SOURCES.includes(lead.source) && RELAUNCHABLE_STATUSES.includes(lead.status),
    targets: canEdit ? allowedNextStatuses(lead.status, "humain") : [],
    assignees: can(user, "leads:assign")
      ? people.filter((p) => p.active).map((p) => ({ id: p.id, name: p.fullName?.trim() || p.email }))
      : [],
    rgpd,
    otherLeads,
  };
}

// ---------------------------------------------------------------------------
// Photos de la demande
// ---------------------------------------------------------------------------

export type LeadPhoto = {
  url: string;
  /** HEIC / HEIF : la plupart des navigateurs (hors Safari) ne l'affichent pas en vignette. */
  heic: boolean;
};

export type LeadPhotosView =
  | { status: "aucune" }
  | { status: "ok"; photos: LeadPhoto[]; /** Photos absentes du stockage. */ missing: number }
  | { status: "indisponible"; count: number; reason: "non_configure" | "erreur" };

/**
 * Liens signés (courte durée) vers les photos d'une demande. `sign` vaut `null` quand le stockage
 * n'est pas configuré ; une erreur du stockage n'empêche jamais d'afficher la fiche.
 */
export async function loadLeadPhotos(
  paths: string[],
  sign: ((paths: string[]) => Promise<string[]>) | null,
  report: (error: unknown, context: Record<string, unknown>) => void,
): Promise<LeadPhotosView> {
  if (paths.length === 0) return { status: "aucune" };
  if (!sign) return { status: "indisponible", count: paths.length, reason: "non_configure" };
  try {
    const urls = await sign(paths);
    const photos = urls.map((url) => ({ url, heic: /\.(heic|heif)$/i.test(new URL(url).pathname) }));
    return { status: "ok", photos, missing: paths.length - photos.length };
  } catch (err) {
    report(err, { source: "fiche.photos" });
    return { status: "indisponible", count: paths.length, reason: "erreur" };
  }
}
