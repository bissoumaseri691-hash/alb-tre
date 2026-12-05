import { eq } from "drizzle-orm";
import { messages, type Contact, type Lead, type Message } from "@/db/schema";
import { isMobilePhone } from "@/lib/crm";
import { SERVICES, isServiceKey } from "@/lib/domain";
import {
  EN_FILE_LEASE_MS,
  chooseChannel,
  createSignedToken,
  sanitizeFirstName,
  sendTemplatedMessage,
  verifySignedToken,
  type ChannelChoice,
  type ChannelPrefs,
  type TemplateKey,
} from "@/lib/messaging";
import { getSetting } from "@/lib/settings";
import {
  APPROVALS_PATH,
  COLLECTE_EVENT_TYPES,
  countLeadEvents,
  hasLeadEvent,
  notifyOwnersOnce,
  recordLeadEventOnce,
} from "./journal";
import { COLLECTE_AGENT, type SendingDeps } from "./types";

/**
 * Messages de l'agent 1 au client (accusé de réception, demande de complément, relance, refus
 * hors zone). Tous passent par `sendTemplatedMessage` (lib/messaging) : mention « Assistant
 * automatique de … », opposition, consentement, modèle pré-approuvé ou file « À valider »,
 * simulation, idempotence. Ici : choix du canal, plage horaire, variables et suites à donner.
 *
 * Aucun texte n'est rédigé par l'IA : seuls le prénom, le libellé du service (catalogue) et le
 * lien du mini-formulaire entrent dans les modèles. Jamais de prix, de délai ni de disponibilité.
 */

/** Clés d'idempotence : UN message par demande et par usage, quel que soit le canal. */
export const MESSAGE_KEYS = {
  accuse: (leadId: string) => `accuse:${leadId}`,
  complement: (leadId: string) => `complement:${leadId}`,
  relanceComplement: (leadId: string) => `relance-complement:${leadId}`,
  refusHorsZone: (leadId: string) => `refus-hors-zone:${leadId}`,
} as const;

/**
 * Une première réponse envoyée dans ce délai après la réception ignore la plage horaire des SMS :
 * la personne vient de remplir le formulaire (SPEC : première réponse en moins de 5 minutes,
 * 24 h/24). Au-delà (réponse tardive, relance), la plage horaire est respectée.
 */
export const FIRST_RESPONSE_WINDOW_MS = 15 * 60_000;

/** Nombre maximal de reports d'un même message (garde-fou contre une plage horaire mal réglée). */
export const MAX_DEFERRALS = 5;

// ---------------------------------------------------------------------------
// Lien du mini-formulaire de complément
// ---------------------------------------------------------------------------

/** But (`p`) du jeton du mini-formulaire : un jeton émis pour un autre usage est refusé. */
export const COMPLEMENT_TOKEN_PURPOSE = "complement";
export const COMPLEMENT_PATH = "/completer";

/** Jeton signé `{ p: "complement", l: <leadId> }`, valable `validityDays` jours. */
export function createComplementToken(leadId: string, validityDays: number, now: Date): string {
  return createSignedToken({ p: COMPLEMENT_TOKEN_PURPOSE, l: leadId }, validityDays * 86_400, now);
}

/** Lien `{appUrl}/completer/<jeton>` envoyé au client. */
export function buildComplementLink(appUrl: string, leadId: string, validityDays: number, now: Date): string {
  return `${appUrl.replace(/\/+$/, "")}${COMPLEMENT_PATH}/${createComplementToken(leadId, validityDays, now)}`;
}

/** Demande visée par un jeton de complément valide, sinon null (altéré, expiré, autre usage). */
export function readComplementToken(token: string | null | undefined, now: Date = new Date()): { leadId: string } | null {
  if (!token) return null;
  const payload = verifySignedToken(token, now);
  if (!payload || payload.p !== COMPLEMENT_TOKEN_PURPOSE || typeof payload.l !== "string") return null;
  return { leadId: payload.l };
}

// ---------------------------------------------------------------------------
// Canal et variables
// ---------------------------------------------------------------------------

type Reachable = Pick<Contact, "email" | "emailNormalized" | "phoneE164">;

/**
 * Choix du canal. `ignoreQuietHours` (première réponse à chaud) : la plage horaire des SMS est
 * considérée ouverte ; sinon `chooseChannel` peut renvoyer `notBefore` (SMS différé).
 */
export function chooseSendChannel(
  contact: Reachable,
  prefs: ChannelPrefs,
  now: Date,
  opts: { ignoreQuietHours: boolean },
): ChannelChoice | null {
  const target = { email: contact.emailNormalized ?? contact.email, phoneE164: contact.phoneE164 };
  const choice = chooseChannel(target, prefs, now);
  if (!choice || !opts.ignoreQuietHours) return choice;
  const hasMobile = Boolean(contact.phoneE164 && isMobilePhone(contact.phoneE164));
  if (prefs.preferred === "sms" && hasMobile) return { channel: "sms" };
  return { channel: choice.channel };
}

/** Vrai si la demande vient d'arriver (fenêtre de la première réponse à chaud). */
export function isWithinFirstResponseWindow(lead: Pick<Lead, "receivedAt">, now: Date): boolean {
  return now.getTime() - lead.receivedAt.getTime() <= FIRST_RESPONSE_WINDOW_MS;
}

/**
 * Libellé du service dans un message : celui du catalogue, sans parenthèse finale et sans
 * majuscule initiale (« votre demande (ménage fin de bail / état des lieux) ») ; service
 * inconnu : « nettoyage ».
 */
export function serviceLabelForMessage(service: string | null | undefined): string {
  if (!service || !isServiceKey(service)) return "nettoyage";
  const label = SERVICES[service].label.replace(/\s*\([^)]*\)\s*$/, "").trim();
  return label.charAt(0).toLocaleLowerCase("fr-FR") + label.slice(1);
}

/**
 * Variables des modèles (`TEMPLATE_VARIABLES` de lib/messaging). Toutes sont fournies, même
 * vides, pour qu'un modèle modifié dans « Réglages » ne fasse jamais échouer un envoi. Prénom
 * inconnu ou douteux : vide (le rendu donne « bonjour, » sans espace superflu).
 */
export function buildTemplateVariables(p: {
  contact: Pick<Contact, "firstName">;
  lead: Pick<Lead, "service">;
  link: string | null;
}): Record<string, string> {
  return {
    prenom: sanitizeFirstName(p.contact.firstName) ?? "",
    service: serviceLabelForMessage(p.lead.service),
    lien_formulaire: p.link ?? "",
  };
}

// ---------------------------------------------------------------------------
// Envoi
// ---------------------------------------------------------------------------

export type LeadSendResult =
  /** Parti (ou simulé) : le client l'a reçu, ou l'aurait reçu hors simulation. */
  | { kind: "sent"; status: "envoye" | "simule"; messageId: string; channel: string }
  /** Modèle non pré-approuvé : le message attend dans la file « À valider ». */
  | { kind: "pending_approval"; messageId: string; channel: string }
  /** Bloqué par un garde-fou (consentement absent, opposition, agent arrêté, validation refusée…). */
  | { kind: "blocked"; detail: string; messageId: string }
  /** Ni email valide ni mobile : aucun message possible. */
  | { kind: "unreachable" }
  /** Rien n'est parti : rappeler à partir de `until`. */
  | { kind: "deferred"; until: Date };

export type LeadSendParams = {
  lead: Pick<Lead, "id" | "service" | "receivedAt">;
  contact: Pick<Contact, "id" | "firstName" | "email" | "emailNormalized" | "phoneE164">;
  templateKey: TemplateKey;
  idempotencyKey: string;
  /** Première réponse à la demande (peut ignorer la plage horaire si elle part à chaud). */
  firstResponse: boolean;
  /** Lien du mini-formulaire (modèles de complément), sinon null. */
  link: string | null;
};

async function findMessageByKey(deps: SendingDeps, idempotencyKey: string): Promise<Message | null> {
  const rows = await deps.db.select().from(messages).where(eq(messages.idempotencyKey, idempotencyKey)).limit(1);
  return rows[0] ?? null;
}

/** Suites communes à tout envoi : validation requise → propriétaires prévenus ; blocage → historique. */
async function followUp(
  deps: SendingDeps,
  p: LeadSendParams,
  outcome: { messageId: string; status: Message["status"]; detail?: string | null; channel: string; updatedAt?: Date },
): Promise<LeadSendResult> {
  switch (outcome.status) {
    case "envoye":
    case "simule":
      return { kind: "sent", status: outcome.status, messageId: outcome.messageId, channel: outcome.channel };
    case "en_attente_validation":
      await notifyOwnersOnce(deps, {
        leadId: p.lead.id,
        ref: `validation:${outcome.messageId}`,
        notification: {
          kind: "validation_requise",
          firstName: p.contact.firstName,
          service: p.lead.service,
          path: APPROVALS_PATH,
        },
      });
      return { kind: "pending_approval", messageId: outcome.messageId, channel: outcome.channel };
    case "bloque": {
      const detail = outcome.detail ?? "inconnu";
      // L'humain doit savoir pourquoi rien n'est parti.
      await recordLeadEventOnce(deps.db, {
        leadId: p.lead.id,
        type: COLLECTE_EVENT_TYPES.messageBloque,
        ref: p.idempotencyKey,
        data: { modele: p.templateKey, motif: detail },
      });
      return { kind: "blocked", detail, messageId: outcome.messageId };
    }
    case "en_file": {
      // Envoi en cours ailleurs, ou interrompu : à reprendre quand la prise en charge aura expiré.
      const base = outcome.updatedAt ?? deps.now();
      return { kind: "deferred", until: new Date(base.getTime() + EN_FILE_LEASE_MS + 1_000) };
    }
    default:
      // `echec` lève une MessageSendError dans sendTemplatedMessage ; `recu` ne concerne pas un envoi.
      throw new Error(`Statut de message inattendu après envoi : ${outcome.status}`);
  }
}

/**
 * Envoie (une seule fois) un message de modèle au client d'une demande.
 *
 * - Un message déjà créé pour cette clé n'est jamais recréé : son état est relu ; seul un échec
 *   du fournisseur (ou un envoi abandonné) est repris par `sendTemplatedMessage`.
 * - Canal : `chooseChannel` avec `collecte.canalComplement` et `horaires` ; première réponse à
 *   chaud : plage horaire des SMS ignorée ; sinon SMS différé → `deferred` (rien n'est créé).
 * - `en_attente_validation` → propriétaires prévenus (« /a-valider ») ; `bloque` → événement
 *   `message_bloque` avec le motif.
 * Un échec du fournisseur lève `MessageSendError` : l'orchestrateur rejoue l'étape.
 */
export async function sendLeadMessage(deps: SendingDeps, p: LeadSendParams): Promise<LeadSendResult> {
  const send = (channel: "email" | "sms") =>
    sendTemplatedMessage(deps.messaging, {
      sentBy: COLLECTE_AGENT,
      agent: COLLECTE_AGENT,
      leadId: p.lead.id,
      contactId: p.contact.id,
      templateKey: p.templateKey,
      channel,
      variables: buildTemplateVariables({ contact: p.contact, lead: p.lead, link: p.link }),
      idempotencyKey: p.idempotencyKey,
      purpose: "reponse_demande",
    });

  const existing = await findMessageByKey(deps, p.idempotencyKey);
  if (existing) {
    if (existing.status !== "echec" && existing.status !== "en_file") {
      return followUp(deps, p, {
        messageId: existing.id,
        status: existing.status,
        detail: existing.statusDetail,
        channel: existing.channel,
      });
    }
    // Échec du fournisseur ou envoi abandonné : reprise par lib/messaging (canal d'origine conservé).
    const resumed = await send(existing.channel === "sms" ? "sms" : "email");
    return followUp(deps, p, { ...resumed, channel: existing.channel, updatedAt: existing.updatedAt });
  }

  const [collecte, horaires] = await Promise.all([getSetting(deps.db, "collecte"), getSetting(deps.db, "horaires")]);
  const now = deps.now();
  const choice = chooseSendChannel(
    p.contact,
    {
      preferred: collecte.canalComplement,
      smsStart: horaires.smsDebut,
      smsEnd: horaires.smsFin,
      timezone: horaires.fuseau,
    },
    now,
    { ignoreQuietHours: p.firstResponse && isWithinFirstResponseWindow(p.lead, now) },
  );
  if (!choice) return { kind: "unreachable" };

  if (choice.notBefore && choice.notBefore.getTime() > now.getTime()) {
    const until = choice.notBefore.toISOString();
    const ref = `${p.idempotencyKey}:${until}`;
    if (!(await hasLeadEvent(deps.db, p.lead.id, COLLECTE_EVENT_TYPES.envoiDiffere, ref))) {
      const deferrals = await countLeadEvents(deps.db, p.lead.id, COLLECTE_EVENT_TYPES.envoiDiffere, {
        key: "cle",
        value: p.idempotencyKey,
      });
      // Plage horaire qui ne s'ouvre jamais (réglage incohérent) : on cesse d'attendre.
      if (deferrals >= MAX_DEFERRALS) return { kind: "unreachable" };
      await recordLeadEventOnce(deps.db, {
        leadId: p.lead.id,
        type: COLLECTE_EVENT_TYPES.envoiDiffere,
        ref,
        data: { cle: p.idempotencyKey, modele: p.templateKey, canal: choice.channel, jusqua: until },
      });
    }
    return { kind: "deferred", until: choice.notBefore };
  }

  const outcome = await send(choice.channel);
  return followUp(deps, p, { ...outcome, channel: choice.channel });
}
