import { and, eq, isNull } from "drizzle-orm";
import { leads, type Lead } from "@/db/schema";
import type { Db, DbOrTx } from "@/db/types";
import { LEAD_EVENT_TYPES, LeadNotFoundError, changeLeadStatus, updateLeadDetails } from "@/lib/crm";
import {
  TERMINAL_LEAD_STATUSES,
  isServiceKey,
  type LeadStatus,
  type QuoteField,
  type RejectionReason,
} from "@/lib/domain";
import { evaluateZone, getActiveServiceArea } from "@/lib/geo";
import { BLOCK_REASONS } from "@/lib/messaging";
import { getSetting } from "@/lib/settings";
import { isInboundLead, loadLeadContext, type LeadContext } from "./context";
import {
  decideQualification,
  type DecisionLocation,
  type DecisionService,
  type QualificationDecision,
  type QualificationInput,
} from "./decide";
import {
  COLLECTE_EVENT_TYPES,
  collecteEvent,
  hasLeadEvent,
  lastLeadEvent,
  leadPath,
  notifyOwnersOnce,
  recordLeadEventOnce,
} from "./journal";
import { hasRawLocation, isGeocoded } from "./location";
import { MESSAGE_KEYS, buildComplementLink, sendLeadMessage } from "./messages";
import { SERVICE_HORS_CATALOGUE, parseStoredExtraction, type Extraction } from "./schema";
import { COLLECTE_ACTOR, COLLECTE_AGENT, type ApplyDeps, type DecideAndApplyResult, type NotifyingDeps } from "./types";

/**
 * Application de la décision de qualification (SPEC « Agent 1 », étapes 2, 4, 5 et 6).
 *
 * Chaque effet est idempotent, pour qu'une étape rejouée ne refasse rien :
 * - statut : transition vérifiée sous verrou, uniquement depuis le statut attendu (l'agent
 *   n'écrase jamais une décision prise entre-temps par une personne) ;
 * - message au client : clé d'idempotence déterministe (`messages.idempotency_key`) ;
 * - événement vers l'orchestrateur : identifiant déterministe, émis APRÈS l'écriture en base
 *   (la base est la source de vérité), puis marqueur d'achèvement ;
 * - historique et notifications Telegram : marqueurs `data.ref` (journal.ts).
 *
 * Reprise : si la demande a déjà quitté « nouveau » PAR L'AGENT (étape interrompue après le
 * changement de statut, message différé par la plage horaire des SMS), la fonction termine les
 * effets manquants et renvoie la même issue. Un statut posé par une personne n'est jamais touché.
 */

// ---------------------------------------------------------------------------
// Entrée de la décision
// ---------------------------------------------------------------------------

/**
 * Construit l'entrée de `decideQualification` à partir de la fiche (après fusion) :
 * doublon encore ouvert, service retenu, verdict de zone du lieu géocodé, champs de chiffrage.
 * `extraction` absente (demande passée « à compléter » par une personne) : on raisonne comme
 * pour une demande de prestation.
 */
export async function buildQualificationInput(
  db: DbOrTx,
  lead: Lead,
  extraction: Extraction | null,
  opts: { ignoreDuplicate?: boolean } = {},
): Promise<QualificationInput> {
  let openDuplicateOfLeadId: string | null = null;
  if (!opts.ignoreDuplicate && lead.duplicateOfLeadId) {
    const [original] = await db
      .select({ id: leads.id, status: leads.status })
      .from(leads)
      .where(eq(leads.id, lead.duplicateOfLeadId))
      .limit(1);
    if (original && !TERMINAL_LEAD_STATUSES.includes(original.status)) openDuplicateOfLeadId = original.id;
  }

  // Le formulaire prime : le service de la fiche l'emporte sur « hors catalogue » de l'extraction.
  // Une prestation que la société ne propose pas (réglage) est traitée comme hors catalogue.
  const { prestationsProposees } = await getSetting(db, "collecte");
  let service: DecisionService = null;
  if (isServiceKey(lead.service)) {
    service = prestationsProposees.includes(lead.service) ? lead.service : SERVICE_HORS_CATALOGUE;
  } else if (extraction?.service === SERVICE_HORS_CATALOGUE) service = SERVICE_HORS_CATALOGUE;

  let location: DecisionLocation;
  if (isGeocoded(lead)) {
    const area = await getActiveServiceArea(db);
    const verdict = evaluateZone({ lat: lead.lat, lng: lead.lng, citycode: lead.citycode }, area);
    location = { status: "geocodee", inZone: verdict.inZone };
  } else {
    location = { status: hasRawLocation(lead) ? "introuvable" : "absente" };
  }

  return {
    intention: extraction?.intention ?? "demande_prestation",
    openDuplicateOfLeadId,
    service,
    location,
    fields: {
      surfaceM2: lead.surfaceM2,
      quantity: lead.quantity,
      soilingLevel: lead.soilingLevel,
      desiredDate: lead.desiredDate,
      desiredDateText: lead.desiredDateText,
      floor: lead.floor,
      hasElevator: lead.hasElevator,
    },
  };
}

// ---------------------------------------------------------------------------
// Statut
// ---------------------------------------------------------------------------

function unchanged(status: LeadStatus): DecideAndApplyResult {
  return { outcome: "inchange", reason: `statut_${status}` };
}

/**
 * Fait passer la demande de `from` à `to` (et met à jour les champs manquants) dans une seule
 * transaction, sous verrou. Renvoie le statut trouvé si ce n'est pas `from` : une personne (ou
 * une autre exécution) a déjà traité la demande, l'agent ne touche à rien.
 */
export async function transitionLead(
  db: Db,
  p: {
    leadId: string;
    from: LeadStatus;
    to: "a_completer" | "qualifie" | "rejete";
    rejectionReason?: RejectionReason;
    missingFields?: QuoteField[];
    now: Date;
  },
): Promise<{ done: true } | { done: false; status: LeadStatus }> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ status: leads.status }).from(leads).where(eq(leads.id, p.leadId)).limit(1).for("update");
    if (!row) throw new LeadNotFoundError(p.leadId);
    if (row.status !== p.from) return { done: false as const, status: row.status };
    if (p.missingFields) await updateLeadDetails(tx, p.leadId, { missingFields: p.missingFields }, COLLECTE_ACTOR);
    if (p.to !== p.from) {
      await changeLeadStatus(tx, {
        leadId: p.leadId,
        to: p.to,
        ...(p.rejectionReason ? { rejectionReason: p.rejectionReason } : {}),
        ...COLLECTE_ACTOR,
        now: p.now,
      });
    }
    return { done: true as const };
  });
}

/** Vrai si le statut actuel de la demande a été posé par l'agent lui-même. */
async function statusSetByAgent(db: DbOrTx, lead: Pick<Lead, "id" | "status">): Promise<boolean> {
  const last = await lastLeadEvent(db, lead.id, LEAD_EVENT_TYPES.statutChange);
  return (
    last !== null && last.actorType === "agent" && last.actorId === COLLECTE_AGENT && last.data.to === lead.status
  );
}

// ---------------------------------------------------------------------------
// Effets de chaque issue (idempotents)
// ---------------------------------------------------------------------------

/** Aucun canal pour joindre le client : l'historique dit pourquoi rien n'est parti. */
async function recordUnreachable(deps: NotifyingDeps, leadId: string, templateKey: string, key: string): Promise<void> {
  await recordLeadEventOnce(deps.db, {
    leadId,
    type: COLLECTE_EVENT_TYPES.messageBloque,
    ref: key,
    data: { modele: templateKey, motif: "aucun_canal" },
  });
}

/** Demande qui n'est pas une demande de devis : un humain la lit ; aucune réponse automatique. */
async function ensureHumanHandoff(deps: NotifyingDeps, ctx: LeadContext, reason: "intention_autre"): Promise<DecideAndApplyResult> {
  const { lead, contact } = ctx;
  await recordLeadEventOnce(deps.db, {
    leadId: lead.id,
    type: COLLECTE_EVENT_TYPES.interventionHumaineRequise,
    ref: reason,
    data: { motif: reason },
  });
  await notifyOwnersOnce(deps, {
    leadId: lead.id,
    ref: `intervention:${reason}`,
    notification: {
      kind: "intervention_humaine",
      firstName: contact.firstName,
      service: lead.service,
      path: leadPath(lead.id),
    },
  });
  return { outcome: "humain", reason };
}

/** Doublon : événement sur la demande D'ORIGINE (avec l'identifiant de la nouvelle) et propriétaires prévenus. */
async function signalDuplicate(deps: NotifyingDeps, ctx: LeadContext): Promise<void> {
  const { lead, contact } = ctx;
  if (!lead.duplicateOfLeadId) return;
  const [original] = await deps.db
    .select({ id: leads.id, service: leads.service })
    .from(leads)
    .where(eq(leads.id, lead.duplicateOfLeadId))
    .limit(1);
  if (!original) return;
  await recordLeadEventOnce(deps.db, {
    leadId: original.id,
    type: COLLECTE_EVENT_TYPES.demandeEnDouble,
    ref: lead.id,
    data: { nouvelleDemandeId: lead.id, source: lead.source },
  });
  await notifyOwnersOnce(deps, {
    leadId: original.id,
    ref: `doublon:${lead.id}`,
    notification: {
      kind: "lead_doublon",
      firstName: contact.firstName,
      service: original.service,
      path: leadPath(original.id),
    },
  });
}

/** Effets d'un rejet : doublon signalé sur la demande d'origine ; hors zone → refus poli pré-approuvé. */
export async function ensureRejectedEffects(
  deps: ApplyDeps,
  ctx: LeadContext,
  reason: RejectionReason,
): Promise<DecideAndApplyResult> {
  const { lead, contact } = ctx;
  if (reason === "doublon") await signalDuplicate(deps, ctx);
  if (reason === "hors_zone") {
    const idempotencyKey = MESSAGE_KEYS.refusHorsZone(lead.id);
    const sent = await sendLeadMessage(deps, {
      lead,
      contact,
      templateKey: "refus_hors_zone",
      idempotencyKey,
      firstResponse: true,
      link: null,
    });
    if (sent.kind === "deferred") return { outcome: "rejete", reason, deferredUntil: sent.until.toISOString() };
    if (sent.kind === "unreachable") await recordUnreachable(deps, lead.id, "refus_hors_zone", idempotencyKey);
  }
  return { outcome: "rejete", reason };
}

/** Le complément ne peut pas être demandé par message : un humain doit appeler. */
async function signalComplementImpossible(deps: NotifyingDeps, ctx: LeadContext, motif: string): Promise<void> {
  const { lead, contact } = ctx;
  await recordLeadEventOnce(deps.db, {
    leadId: lead.id,
    type: COLLECTE_EVENT_TYPES.complementImpossible,
    ref: motif,
    data: { motif, champsManquants: lead.missingFields },
  });
  await notifyOwnersOnce(deps, {
    leadId: lead.id,
    ref: `complement_impossible:${motif}`,
    notification: {
      kind: "lead_a_completer",
      firstName: contact.firstName,
      service: lead.service,
      path: leadPath(lead.id),
    },
  });
}

/**
 * Effets de « à compléter » : UN message de complément avec le lien signé du mini-formulaire,
 * puis `complementRequestedAt` et l'événement « complément demandé » (qui planifie la relance).
 */
export async function ensureComplementEffects(deps: ApplyDeps, ctx: LeadContext): Promise<DecideAndApplyResult> {
  const { lead, contact } = ctx;
  if (lead.complementRequestedAt) return { outcome: "a_completer" };

  const collecte = await getSetting(deps.db, "collecte");
  const idempotencyKey = MESSAGE_KEYS.complement(lead.id);
  const sent = await sendLeadMessage(deps, {
    lead,
    contact,
    templateKey: "complement_infos",
    idempotencyKey,
    firstResponse: true,
    link: buildComplementLink(deps.appUrl, lead.id, collecte.validiteLienComplementJours, deps.now()),
  });

  switch (sent.kind) {
    case "deferred":
      return { outcome: "a_completer", deferredUntil: sent.until.toISOString() };
    case "unreachable":
      await signalComplementImpossible(deps, ctx, "aucun_canal");
      return { outcome: "a_completer", reason: "aucun_canal" };
    case "blocked":
      // Un refus dans la file « À valider » est une décision humaine : rien à signaler de plus.
      if (sent.detail !== BLOCK_REASONS.validationRefusee) await signalComplementImpossible(deps, ctx, sent.detail);
      return { outcome: "a_completer", reason: `message_bloque:${sent.detail}` };
    case "sent":
    case "pending_approval":
      // La base d'abord, l'événement ensuite, puis le marqueur d'achèvement.
      await recordLeadEventOnce(deps.db, {
        leadId: lead.id,
        type: COLLECTE_EVENT_TYPES.complementDemande,
        ref: idempotencyKey,
        data: {
          canal: sent.channel,
          statutMessage: sent.kind === "sent" ? sent.status : "en_attente_validation",
          champsManquants: lead.missingFields,
        },
      });
      await deps.emit(collecteEvent("complement_demande", lead.id));
      await deps.db
        .update(leads)
        .set({ complementRequestedAt: deps.now() })
        .where(and(eq(leads.id, lead.id), isNull(leads.complementRequestedAt)));
      return { outcome: "a_completer" };
  }
}

/** Référence du marqueur « qualification signalée » (événement émis et propriétaires prévenus). */
const QUALIFIED_REF = "lead_qualifie";

/**
 * Effets de « qualifié » : événement « lead qualifié » (déclenche l'agent 2), propriétaires
 * prévenus, puis accusé de réception au client. L'accusé peut être différé (plage horaire des
 * SMS) sans retarder le reste.
 */
export async function ensureQualifiedEffects(deps: ApplyDeps, ctx: LeadContext): Promise<DecideAndApplyResult> {
  const { lead, contact } = ctx;
  if (!(await hasLeadEvent(deps.db, lead.id, COLLECTE_EVENT_TYPES.notificationEquipe, QUALIFIED_REF))) {
    await deps.emit(collecteEvent("lead_qualifie", lead.id));
    await notifyOwnersOnce(deps, {
      leadId: lead.id,
      ref: QUALIFIED_REF,
      notification: {
        kind: "lead_qualifie",
        firstName: contact.firstName,
        service: lead.service,
        path: leadPath(lead.id),
      },
    });
  }

  const idempotencyKey = MESSAGE_KEYS.accuse(lead.id);
  const sent = await sendLeadMessage(deps, {
    lead,
    contact,
    templateKey: "accuse_reception",
    idempotencyKey,
    firstResponse: true,
    link: null,
  });
  if (sent.kind === "deferred") return { outcome: "qualifie", deferredUntil: sent.until.toISOString() };
  if (sent.kind === "unreachable") await recordUnreachable(deps, lead.id, "accuse_reception", idempotencyKey);
  return { outcome: "qualifie" };
}

// ---------------------------------------------------------------------------
// Décision appliquée
// ---------------------------------------------------------------------------

/** Applique une décision à une demande actuellement dans le statut `from`. */
export async function applyDecision(
  deps: ApplyDeps,
  ctx: LeadContext,
  decision: QualificationDecision,
  from: LeadStatus,
): Promise<DecideAndApplyResult> {
  const { lead } = ctx;
  const now = deps.now();
  switch (decision.outcome) {
    case "humain":
      return ensureHumanHandoff(deps, ctx, decision.reason);
    case "rejete": {
      const moved = await transitionLead(deps.db, {
        leadId: lead.id,
        from,
        to: "rejete",
        rejectionReason: decision.reason,
        now,
      });
      if (!moved.done) return unchanged(moved.status);
      return ensureRejectedEffects(deps, ctx, decision.reason);
    }
    case "a_completer": {
      const moved = await transitionLead(deps.db, {
        leadId: lead.id,
        from,
        to: "a_completer",
        missingFields: decision.missingFields,
        now,
      });
      if (!moved.done) return unchanged(moved.status);
      return ensureComplementEffects(deps, { ...ctx, lead: { ...lead, missingFields: decision.missingFields } });
    }
    case "qualifie": {
      const moved = await transitionLead(deps.db, { leadId: lead.id, from, to: "qualifie", missingFields: [], now });
      if (!moved.done) return unchanged(moved.status);
      return ensureQualifiedEffects(deps, ctx);
    }
  }
}

/** Demande déjà sortie de « nouveau » : termine les effets d'une décision de l'agent, sinon ne fait rien. */
async function resumeAppliedDecision(deps: ApplyDeps, ctx: LeadContext): Promise<DecideAndApplyResult> {
  const { lead } = ctx;
  if (!(await statusSetByAgent(deps.db, lead))) return unchanged(lead.status);
  switch (lead.status) {
    case "rejete":
      return lead.rejectionReason ? ensureRejectedEffects(deps, ctx, lead.rejectionReason) : unchanged(lead.status);
    case "a_completer":
      return ensureComplementEffects(deps, ctx);
    case "qualifie":
      return ensureQualifiedEffects(deps, ctx);
    default:
      return unchanged(lead.status);
  }
}

/**
 * Étape « décision » : lit la fiche (extraction enregistrée, lieu géocodé), décide par
 * `decideQualification` et applique. Idempotente : rejouée, elle ne renvoie ni message, ni
 * événement, ni notification déjà partis, et rend la même issue.
 *
 * `deferredUntil` : un message au client attend l'ouverture de la plage horaire des SMS (ou la
 * fin d'un envoi en cours) ; rappeler cette même fonction à partir de cette date.
 */
export async function decideAndApplyStep(deps: ApplyDeps, leadId: string): Promise<DecideAndApplyResult> {
  const ctx = await loadLeadContext(deps.db, leadId);
  const { lead } = ctx;
  if (!isInboundLead(lead)) return { outcome: "inchange", reason: "source_non_entrante" };
  if (lead.status !== "nouveau") return resumeAppliedDecision(deps, ctx);

  const extraction = parseStoredExtraction(lead.extracted);
  // Extraction impossible (sortie invalide, agent arrêté) : un humain a été prévenu.
  if (!extraction) return { outcome: "inchange", reason: "extraction_absente" };

  const decision = decideQualification(await buildQualificationInput(deps.db, lead, extraction));
  return applyDecision(deps, ctx, decision, "nouveau");
}
