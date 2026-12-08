/**
 * Alerte de rappel : dès qu'une demande du site ou d'une publicité Meta arrive, les
 * propriétaires sont prévenus pour rappeler dans les 5 minutes ; relances si personne n'a
 * rappelé (réglage `notifications.relancesRappelMinutes`, 5 puis 15 minutes par défaut).
 *
 * Décisions du dirigeant (5 décembre 2026) :
 * - canal : WhatsApp (API officielle de Meta), Telegram en secours si WhatsApp n'est pas
 *   configuré, n'a pas de numéro pour ce propriétaire ou échoue ;
 * - contenu : prénom, prestation, commune et lien vers la fiche. JAMAIS le téléphone, l'email
 *   ni l'adresse : le bouton « Appeler » est sur la fiche ;
 * - « rappelé » : demande passée en « Contacté » (ou au-delà, ou close), ou note d'appel ajoutée.
 *
 * Alerte interne : pas de file de validation (ce n'est pas un message à un client) ; elle part
 * aussi en mode simulation (la demande, elle, est réelle). Une seule alerte par demande, même si
 * l'événement « demande reçue » est réémis (reprise, retraitement) : la base fait foi.
 * Les relances ne partent qu'aux heures d'appel (réglages `horaires`, plage des SMS).
 */
import { and, eq, inArray, or } from "drizzle-orm";
import { contacts, leadEvents, leads, users } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { LEAD_EVENT_TYPES, recordLeadEvent } from "@/lib/crm/events";
import { normalizePhone } from "@/lib/crm/normalize";
import { COLLECTE_SOURCES, SERVICES, isServiceKey, type LeadStatus } from "@/lib/domain";
import { isWithinSmsWindow } from "@/lib/messaging/channel";
import { sanitizeErrorMessage, sanitizeFirstName } from "@/lib/messaging/sanitize";
import { getSetting } from "@/lib/settings";
import { formatTelegramMessage, sanitizeCity } from "./format";
import type { TelegramClient } from "./telegram";
import { templateParam, type WhatsAppClient } from "./whatsapp";

/** Statuts qui veulent dire « quelqu'un s'en est occupé » : plus de relance. */
export const CALLED_BACK_STATUSES: readonly LeadStatus[] = ["contacte", "visite_prevue", "signe", "perdu", "rejete"];

/** Type d'événement de l'historique (« Équipe prévenue »). */
export const CALLBACK_EVENT_TYPE = "notification_equipe";

export type CallbackKind = "alerte" | "relance";

export type CallbackDeps = {
  db: DbOrTx;
  whatsapp: WhatsAppClient;
  telegram: TelegramClient;
  /** Adresse du tableau de bord (lien vers la fiche). */
  appUrl: string;
  now: () => Date;
  reportError?: (err: unknown, context: Record<string, unknown>) => void;
};

// ---------------------------------------------------------------------------
// Décision
// ---------------------------------------------------------------------------

export type CallbackPlan =
  | { send: true; receivedAt: string; relances: number[] }
  | { send: false; reason: "introuvable" | "saisie_manuelle" | "desactivee" | "deja_alertee" };

/** Faut-il alerter pour cette demande ? Lit aussi les délais de relance (sortie d'étape : JSON simple). */
export async function planCallbackAlert(db: DbOrTx, leadId: string): Promise<CallbackPlan> {
  const [lead] = await db
    .select({ source: leads.source, receivedAt: leads.receivedAt })
    .from(leads)
    .where(eq(leads.id, leadId))
    .limit(1);
  if (!lead) return { send: false, reason: "introuvable" };
  // Une demande saisie à la main vient d'un échange avec l'équipe : personne à « rappeler vite ».
  if (!COLLECTE_SOURCES.includes(lead.source)) return { send: false, reason: "saisie_manuelle" };
  const notifications = await getSetting(db, "notifications");
  if (!notifications.alerteRappelActive) return { send: false, reason: "desactivee" };
  if (await hasCallbackEvent(db, leadId, "alerte")) return { send: false, reason: "deja_alertee" };
  const relances = [...new Set(notifications.relancesRappelMinutes)].sort((a, b) => a - b);
  return { send: true, receivedAt: lead.receivedAt.toISOString(), relances };
}

async function hasCallbackEvent(db: DbOrTx, leadId: string, kind: CallbackKind, minutes?: number): Promise<boolean> {
  const rows = await db
    .select({ data: leadEvents.data })
    .from(leadEvents)
    .where(and(eq(leadEvents.leadId, leadId), eq(leadEvents.type, CALLBACK_EVENT_TYPE)));
  return rows.some((r) => {
    const d = r.data as { alerte?: unknown; minutes?: unknown };
    return d.alerte === kind && (minutes === undefined || d.minutes === minutes);
  });
}

/** Vrai si quelqu'un a déjà rappelé (statut « Contacté » ou au-delà, demande close, ou note d'appel). */
export async function isCalledBack(db: DbOrTx, leadId: string): Promise<boolean> {
  const [lead] = await db.select({ status: leads.status }).from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!lead) return true;
  if (CALLED_BACK_STATUSES.includes(lead.status)) return true;
  const notes = await db
    .select({ id: leadEvents.id })
    .from(leadEvents)
    .where(and(eq(leadEvents.leadId, leadId), inArray(leadEvents.type, [LEAD_EVENT_TYPES.noteAppel])))
    .limit(1);
  return notes.length > 0;
}

// ---------------------------------------------------------------------------
// Envoi
// ---------------------------------------------------------------------------

export type CallbackSendResult = {
  status: "envoyee" | "deja_rappele" | "hors_heures" | "deja_envoyee" | "introuvable";
  whatsapp: number;
  telegram: number;
  /** Envois tentés et échoués (après le secours). */
  echecs: number;
  /** Propriétaires sans aucun canal utilisable (ni WhatsApp ni Telegram). */
  sansCanal: number;
};

const EMPTY: Omit<CallbackSendResult, "status"> = { whatsapp: 0, telegram: 0, echecs: 0, sansCanal: 0 };

function serviceLabel(service: string | null): string | null {
  return service && isServiceKey(service) ? SERVICES[service].label : null;
}

/** Numéro WhatsApp d'un propriétaire (chiffres, avec indicatif), ou null. */
export function whatsappRecipient(phone: string | null | undefined): string | null {
  const e164 = normalizePhone(phone);
  return e164 ? e164.replace(/^\+/, "") : null;
}

/**
 * Envoie l'alerte (ou une relance) à chaque propriétaire actif : WhatsApp d'abord, Telegram en
 * secours. N'échoue jamais pour un problème d'envoi (compté et signalé) ; seule une panne de la
 * base remonte (l'étape Inngest est alors rejouée).
 */
export async function sendCallbackAlert(
  deps: CallbackDeps,
  p: { leadId: string; kind: CallbackKind; minutes?: number },
): Promise<CallbackSendResult> {
  const { db } = deps;
  if (p.kind === "relance") {
    if (await isCalledBack(db, p.leadId)) return { status: "deja_rappele", ...EMPTY };
    if (await hasCallbackEvent(db, p.leadId, "relance", p.minutes)) return { status: "deja_envoyee", ...EMPTY };
    const horaires = await getSetting(db, "horaires");
    const window = { smsStart: horaires.smsDebut, smsEnd: horaires.smsFin, timezone: horaires.fuseau };
    if (!isWithinSmsWindow(deps.now(), window)) return { status: "hors_heures", ...EMPTY };
  } else if (await hasCallbackEvent(db, p.leadId, "alerte")) {
    return { status: "deja_envoyee", ...EMPTY };
  }

  const [row] = await db
    .select({
      id: leads.id,
      service: leads.service,
      city: leads.city,
      receivedAt: leads.receivedAt,
      assignedTo: leads.assignedTo,
      firstName: contacts.firstName,
      contactCity: contacts.city,
    })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(leads.id, p.leadId))
    .limit(1);
  if (!row) return { status: "introuvable", ...EMPTY };

  // Destinataires : les propriétaires actifs, plus la personne à qui la demande est assignée
  // (l'assistante qui rappelle les clients), si elle est active. Elle seule peut ouvrir la fiche.
  const recipientFilter = row.assignedTo
    ? and(eq(users.active, true), or(eq(users.role, "proprietaire"), eq(users.id, row.assignedTo)))
    : and(eq(users.active, true), eq(users.role, "proprietaire"));
  const [notifications, owners] = await Promise.all([
    getSetting(db, "notifications"),
    db.select({ id: users.id, phone: users.phone, chatId: users.telegramChatId }).from(users).where(recipientFilter),
  ]);

  const firstName = sanitizeFirstName(row.firstName);
  const service = serviceLabel(row.service);
  const city = sanitizeCity(row.city) ?? sanitizeCity(row.contactCity);
  const minutes = p.minutes ?? null;
  const path = `/leads/${row.id}`;
  const template = p.kind === "alerte" ? notifications.whatsappModeleAlerte : notifications.whatsappModeleRelance;
  const bodyParams = [
    templateParam(firstName, "Prénom non indiqué"),
    templateParam(service, "Prestation à préciser"),
    templateParam(city, "Ville non indiquée"),
    ...(p.kind === "relance" ? [String(minutes ?? 0)] : []),
  ];
  const telegramText = formatTelegramMessage(
    {
      kind: p.kind === "alerte" ? "rappel_alerte" : "rappel_relance",
      firstName,
      service: row.service,
      city,
      minutes,
      path,
    },
    deps.appUrl,
  );

  const result: CallbackSendResult = { status: "envoyee", ...EMPTY };
  for (const owner of owners) {
    const to = whatsappRecipient(owner.phone);
    if (deps.whatsapp.configured && template && to) {
      try {
        await deps.whatsapp.sendTemplate({ to, template, language: notifications.whatsappLangue, bodyParams, urlSuffix: row.id });
        result.whatsapp += 1;
        continue;
      } catch (err) {
        report(deps, err, { userId: owner.id, canal: "whatsapp", alerte: p.kind });
      }
    }
    // Secours Telegram (si les alertes Telegram sont actives et ce propriétaire a un identifiant).
    if (notifications.telegramActif && owner.chatId) {
      try {
        await deps.telegram.sendMessage(owner.chatId, telegramText);
        result.telegram += 1;
        continue;
      } catch (err) {
        report(deps, err, { userId: owner.id, canal: "telegram", alerte: p.kind });
        result.echecs += 1;
        continue;
      }
    }
    if (deps.whatsapp.configured && template && to) result.echecs += 1;
    else result.sansCanal += 1;
  }

  await recordLeadEvent(db, {
    leadId: row.id,
    type: CALLBACK_EVENT_TYPE,
    actorType: "systeme",
    data: {
      alerte: p.kind,
      ...(minutes !== null ? { minutes } : {}),
      whatsapp: result.whatsapp,
      telegram: result.telegram,
      echecs: result.echecs,
      sansCanal: result.sansCanal,
    },
  });
  return result;
}

function report(deps: CallbackDeps, err: unknown, context: Record<string, unknown>): void {
  console.error("[alerte-rappel] Échec d'un envoi", { ...context, error: sanitizeErrorMessage(err) });
  try {
    deps.reportError?.(err, { source: "alerte-rappel", ...context });
  } catch {
    // Le signalement ne doit jamais faire échouer l'alerte.
  }
}
