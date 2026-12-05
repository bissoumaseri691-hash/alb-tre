import { and, eq, isNull } from "drizzle-orm";
import { leads, messages } from "@/db/schema";
import { getAgentControl } from "@/lib/agents";
import { BLOCK_REASONS } from "@/lib/messaging";
import { getSetting } from "@/lib/settings";
import { loadLeadContext } from "./context";
import { COLLECTE_EVENT_TYPES, hasLeadEvent, recordLeadEventOnce } from "./journal";
import { MESSAGE_KEYS, buildComplementLink, sendLeadMessage } from "./messages";
import { COLLECTE_AGENT, type ReminderResult, type SendingDeps } from "./types";

/**
 * Relance du complément (SPEC « Agent 1 », étape 4 : « une relance à J+1 au maximum »).
 *
 * UNE SEULE relance par demande, et seulement si :
 * - la demande est toujours « à compléter » (arrêt immédiat dès que le statut change) ;
 * - aucun complément n'a été reçu et aucune relance n'est déjà partie ;
 * - le message de complément est réellement parti (ou simulé), depuis au moins
 *   `collecte.delaiRelanceComplementHeures` ;
 * - l'agent peut tourner.
 * La relance respecte toujours la plage horaire des SMS (jamais l'exception « réponse à chaud »).
 *
 * Mode d'emploi pour l'orchestrateur : appeler la fonction dès l'événement « complément
 * demandé » ; tant qu'elle renvoie `deferredUntil`, attendre cette date puis la rappeler.
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export async function sendComplementReminder(deps: SendingDeps, leadId: string): Promise<ReminderResult> {
  const { db } = deps;
  const ctx = await loadLeadContext(db, leadId);
  const { lead, contact } = ctx;
  const now = deps.now();

  if (lead.status !== "a_completer") return { sent: false, reason: `statut_${lead.status}` };
  if (lead.complementReminderAt) return { sent: false, reason: "deja_relance" };
  if (lead.complementReceivedAt || (await hasLeadEvent(db, lead.id, COLLECTE_EVENT_TYPES.complementRecu))) {
    return { sent: false, reason: "complement_recu" };
  }

  const control = await getAgentControl(db, COLLECTE_AGENT, now);
  if (!control.canRun) return { sent: false, reason: control.enabled ? "plafond_ia_atteint" : "agent_arrete" };

  const collecte = await getSetting(db, "collecte");
  const delayMs = collecte.delaiRelanceComplementHeures * HOUR_MS;

  // La relance ne part que si le premier message est réellement parti, et pas avant le délai.
  const [original] = await db
    .select()
    .from(messages)
    .where(eq(messages.idempotencyKey, MESSAGE_KEYS.complement(lead.id)))
    .limit(1);
  if (!original) return { sent: false, reason: "complement_non_demande" };

  if (original.status === "en_attente_validation" || original.status === "en_file" || original.status === "echec") {
    // Pas encore parti (file « À valider », envoi en cours) : on revient plus tard, tant que le
    // lien du mini-formulaire reste valable.
    const linkExpiresAt = original.createdAt.getTime() + collecte.validiteLienComplementJours * DAY_MS;
    const retryAt = now.getTime() + delayMs;
    if (retryAt >= linkExpiresAt) return { sent: false, reason: "lien_expire" };
    return { sent: false, reason: `complement_${original.status}`, deferredUntil: new Date(retryAt).toISOString() };
  }
  if (original.status !== "envoye" && original.status !== "simule") {
    return { sent: false, reason: "complement_non_envoye" };
  }

  const dueAt = (original.sentAt ?? original.updatedAt).getTime() + delayMs;
  if (now.getTime() < dueAt) return { sent: false, reason: "trop_tot", deferredUntil: new Date(dueAt).toISOString() };

  const idempotencyKey = MESSAGE_KEYS.relanceComplement(lead.id);
  const sent = await sendLeadMessage(deps, {
    lead,
    contact,
    templateKey: "relance_complement",
    idempotencyKey,
    firstResponse: false,
    link: buildComplementLink(deps.appUrl, lead.id, collecte.validiteLienComplementJours, now),
  });

  switch (sent.kind) {
    case "deferred":
      return { sent: false, reason: "plage_horaire", deferredUntil: sent.until.toISOString() };
    case "unreachable":
      return { sent: false, reason: "aucun_canal" };
    case "blocked":
      return {
        sent: false,
        reason: sent.detail === BLOCK_REASONS.validationRefusee ? "validation_refusee" : `message_bloque:${sent.detail}`,
      };
    case "sent":
    case "pending_approval": {
      // La relance existe (partie, simulée ou en attente de validation) : il n'y en aura pas d'autre.
      await recordLeadEventOnce(db, {
        leadId: lead.id,
        type: COLLECTE_EVENT_TYPES.complementRelance,
        ref: idempotencyKey,
        data: { canal: sent.channel, statutMessage: sent.kind === "sent" ? sent.status : "en_attente_validation" },
      });
      await db
        .update(leads)
        .set({ complementReminderAt: now })
        .where(and(eq(leads.id, lead.id), isNull(leads.complementReminderAt)));
      return sent.kind === "sent" ? { sent: true } : { sent: false, reason: "en_attente_validation" };
    }
  }
}
