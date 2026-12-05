import { z } from "zod";
import { NonRetriableError } from "inngest";
import {
  complementReceived,
  complementRequested,
  inngest,
  leadReceived,
  metaLeadgenReceived,
} from "@/inngest/client";
import { createRuntimeDeps, type RuntimeDeps } from "@/inngest/deps";
import { failFastOn, followDeferrals, toStepTools, type StepTools } from "@/inngest/steps";
import type { LeadgenChange } from "@/lib/meta";
import { captureError } from "@/lib/observability";
import { decideAndApplyStep } from "./apply";
import { checkCollecteControl } from "./control";
import { extractLeadStep } from "./extraction";
import { isNonRetriable, recordProcessingFailure } from "./failure";
import { ingestMetaLead, type IngestMetaLeadDeps } from "./ingest";
import { collecteEventId } from "./journal";
import { geocodeLeadStep } from "./location";
import { reevaluateAfterComplement } from "./pipeline";
import { sendComplementReminder } from "./reminder";
import { alertUnprocessedLeads, findComplementsToReevaluate, findLeadsToReprocess } from "./safety";
import type { CollecteDeps, NotifyingDeps } from "./types";

/**
 * Câblage Inngest de l'agent 1 (voir README.md, « Câblage Inngest »).
 *
 * Chaque fonction est une coquille fine : un `step.run` par étape du cœur, qui ne renvoie que
 * des identifiants et des statuts. Les gestionnaires (`handle…`) reçoivent leurs dépendances et
 * un `step` minimal : les tests les exécutent avec un faux `step` et des fausses dépendances.
 */

// ---------------------------------------------------------------------------
// Réglages de l'orchestration
// ---------------------------------------------------------------------------

/** Âge à partir duquel une demande « nouveau » ou un complément non réévalué est renvoyé. */
export const REPROCESS_AFTER_MINUTES = 10;

/** Fréquence du filet de sécurité. */
export const SURVEILLANCE_CRON = "*/10 * * * *";

export const COLLECTE_FUNCTION_IDS = {
  metaLeadgen: "collecte-meta-leadgen",
  traiterLead: "collecte-traiter-lead",
  relanceComplement: "collecte-relance-complement",
  complementRecu: "collecte-complement-recu",
  surveillance: "collecte-surveillance",
} as const;

/** Identifiant de l'événement « lead reçu » émis par le filet de sécurité (un seul renvoi par demande). */
export function reprocessEventId(leadId: string): string {
  return `${collecteEventId("lead_recu", leadId)}-reprise`;
}

/** Identifiant de l'événement « complément reçu » renvoyé par le filet de sécurité. */
export function complementReprocessEventId(leadId: string, complementReceivedAt: string): string {
  return `complement-recu-${leadId}-reprise-${Date.parse(complementReceivedAt)}`;
}

const LeadEventData = z.object({ leadId: z.uuid() });

/** Données d'événement validées (les événements viennent de notre code, mais restent des entrées). */
function leadIdOf(data: unknown): string {
  const parsed = LeadEventData.safeParse(data);
  if (!parsed.success) throw new NonRetriableError("Événement sans identifiant de demande valide.");
  return parsed.data.leadId;
}

/** Exécute une fonction du cœur ; ses erreurs définitives ne sont pas rejouées. */
function core<T>(fn: () => Promise<T>): Promise<T> {
  return failFastOn(isNonRetriable, fn);
}

// ---------------------------------------------------------------------------
// Gestionnaires (testables sans Inngest)
// ---------------------------------------------------------------------------

/** Webhook Meta : lecture du lead par l'API Graph, enregistrement, puis « lead reçu » s'il est nouveau. */
export async function handleMetaLeadgen(p: {
  change: LeadgenChange;
  step: StepTools;
  deps: IngestMetaLeadDeps;
}): Promise<{ leadId: string; created: boolean }> {
  const { change, step, deps } = p;
  const result = await step.run("enregistrer-lead-meta", () => core(() => ingestMetaLead(deps, change)));
  if (result.created) {
    await step.sendEvent(
      "emettre-lead-recu",
      leadReceived.create({ leadId: result.leadId }, { id: collecteEventId("lead_recu", result.leadId) }),
    );
  }
  return result;
}

export type TraiterLeadResult = { outcome: string; reason?: string; deferredUntil?: string; attentes?: number };

/**
 * Demande reçue : contrôle, géocodage, extraction IA, géocodage du lieu trouvé par l'IA, décision.
 * Même enchaînement que `processLead`, une étape Inngest par fonction du cœur. Un message
 * reporté (plage horaire des SMS) est attendu puis envoyé par la reprise de la décision.
 */
export async function handleLeadReceived(p: {
  leadId: string;
  step: StepTools;
  deps: CollecteDeps;
}): Promise<TraiterLeadResult> {
  const { leadId, step, deps } = p;

  const control = await step.run("controle", () => core(() => checkCollecteControl(deps, leadId)));
  if (!control.canRun) return { outcome: "inchange", ...(control.reason ? { reason: control.reason } : {}) };

  const firstGeocode = await step.run("geocodage", () => core(() => geocodeLeadStep(deps, leadId)));

  const extraction = await step.run("extraction", () => core(() => extractLeadStep(deps, leadId)));
  switch (extraction.status) {
    case "sortie_invalide":
      return { outcome: "humain", reason: "sortie_ia_invalide" };
    case "agent_arrete":
    case "plafond_ia_atteint":
      return { outcome: "inchange", reason: extraction.status };
    case "ok":
    case "deja_fait":
      break;
  }

  if (firstGeocode.status === "absent") {
    await step.run("geocodage-lieu-trouve", () => core(() => geocodeLeadStep(deps, leadId)));
  }

  const decision = await step.run("decision", () => core(() => decideAndApplyStep(deps, leadId)));
  return followDeferrals(step, "decision", decision, (n) =>
    step.run(`decision-reprise-${n}`, () => core(() => decideAndApplyStep(deps, leadId))),
  );
}

/**
 * Complément demandé : la relance unique. Le cœur dit quand elle est due (`deferredUntil` =
 * envoi du complément + `collecte.delaiRelanceComplementHeures`) ; on attend, puis on rappelle.
 * Annulée dès que le complément est reçu (`cancelOn`) ; le cœur revérifie de toute façon le
 * statut, le complément et la relance déjà partie.
 */
export async function handleComplementRequested(p: {
  leadId: string;
  step: StepTools;
  deps: CollecteDeps;
}): Promise<{ sent: boolean; reason?: string; attentes: number }> {
  const { leadId, step, deps } = p;
  const first = await step.run("relance", () => core(() => sendComplementReminder(deps, leadId)));
  return followDeferrals(step, "relance", first, (n) =>
    step.run(`relance-reprise-${n}`, () => core(() => sendComplementReminder(deps, leadId))),
  );
}

/**
 * Complément reçu : réévaluation sans nouvel appel IA. Si l'accusé de réception (ou le refus
 * hors zone) est reporté, la reprise passe par `decideAndApplyStep`, qui termine les effets
 * d'une décision prise par l'agent sans rien refaire.
 */
export async function handleComplementReceived(p: {
  leadId: string;
  step: StepTools;
  deps: CollecteDeps;
}): Promise<TraiterLeadResult> {
  const { leadId, step, deps } = p;
  const first: TraiterLeadResult = await step.run("reevaluation", () =>
    core(() => reevaluateAfterComplement(deps, leadId)),
  );
  return followDeferrals(step, "reevaluation", first, (n) =>
    step.run(`reevaluation-reprise-${n}`, () => core(() => decideAndApplyStep(deps, leadId))),
  );
}

/**
 * Filet de sécurité (toutes les 10 minutes) : demandes restées « nouveau » et compléments jamais
 * réévalués renvoyés UNE fois dans le circuit, puis alerte des demandes non traitées.
 */
export async function handleSurveillance(p: {
  step: StepTools;
  deps: NotifyingDeps;
}): Promise<{ renvoyees: number; complements: number; alertes: number }> {
  const { step, deps } = p;

  const leadIds = await step.run("demandes-non-traitees", () =>
    findLeadsToReprocess(deps, REPROCESS_AFTER_MINUTES),
  );
  if (leadIds.length > 0) {
    await step.sendEvent(
      "renvoyer-demandes",
      leadIds.map((leadId) => leadReceived.create({ leadId }, { id: reprocessEventId(leadId) })),
    );
  }

  const complements = await step.run("complements-non-reevalues", () =>
    findComplementsToReevaluate(deps, REPROCESS_AFTER_MINUTES),
  );
  if (complements.length > 0) {
    await step.sendEvent(
      "renvoyer-complements",
      complements.map((c) =>
        complementReceived.create(
          { leadId: c.leadId },
          { id: complementReprocessEventId(c.leadId, c.complementReceivedAt) },
        ),
      ),
    );
  }

  const { alerted } = await step.run("alerte-non-traitees", () => alertUnprocessedLeads(deps));
  return { renvoyees: leadIds.length, complements: complements.length, alertes: alerted };
}

/**
 * Échec définitif d'une fonction (erreur non rejouable, ou essais épuisés) : ligne rouge dans
 * l'écran Agents, événement sur la fiche, propriétaires prévenus. Ne lève jamais.
 */
export async function handleCollecteFailure(p: {
  leadId: string | null;
  error: unknown;
  getDeps: () => NotifyingDeps;
}): Promise<void> {
  let deps: NotifyingDeps;
  try {
    deps = p.getDeps();
  } catch (err) {
    // Base inaccessible ou mal configurée : il ne reste que Sentry.
    captureError(err, { source: "collecte.onFailure", etape: "dependances" });
    captureError(p.error, { source: "collecte.onFailure", etape: "erreur_initiale" });
    return;
  }
  await recordProcessingFailure(deps, p.leadId, p.error);
}

// ---------------------------------------------------------------------------
// Fonctions Inngest
// ---------------------------------------------------------------------------

/** Identifiant de la demande dans l'événement d'origine d'un échec, s'il y en a un. */
function failedLeadId(failure: { data: { event: { data?: unknown } } }): string | null {
  const parsed = LeadEventData.safeParse(failure.data.event.data);
  return parsed.success ? parsed.data.leadId : null;
}

function onCollecteFailure(getDeps: () => RuntimeDeps) {
  return async ({ event, error }: { event: { data: { event: { data?: unknown } } }; error: Error }) => {
    await handleCollecteFailure({ leadId: failedLeadId(event), error, getDeps });
  };
}

/** Une seule exécution à la fois par demande (les étapes ne se chevauchent pas). */
const ONE_PER_LEAD = { limit: 1, key: "event.data.leadId" } as const;

/** Annulation d'une exécution quand le même lead reçoit l'événement donné. */
const SAME_LEAD = "async.data.leadId == event.data.leadId";

export function createCollecteFunctions(getDeps: () => RuntimeDeps = createRuntimeDeps) {
  const metaLeadgen = inngest.createFunction(
    {
      id: COLLECTE_FUNCTION_IDS.metaLeadgen,
      name: "Agent 1 — lead Meta reçu",
      triggers: [metaLeadgenReceived],
      retries: 3,
      onFailure: onCollecteFailure(getDeps),
    },
    async ({ event, step }) => handleMetaLeadgen({ change: event.data, step: toStepTools(step), deps: getDeps() }),
  );

  const traiterLead = inngest.createFunction(
    {
      id: COLLECTE_FUNCTION_IDS.traiterLead,
      name: "Agent 1 — qualifier une demande",
      triggers: [leadReceived],
      concurrency: ONE_PER_LEAD,
      retries: 3,
      onFailure: onCollecteFailure(getDeps),
    },
    async ({ event, step }) =>
      handleLeadReceived({ leadId: leadIdOf(event.data), step: toStepTools(step), deps: getDeps() }),
  );

  const relanceComplement = inngest.createFunction(
    {
      id: COLLECTE_FUNCTION_IDS.relanceComplement,
      name: "Agent 1 — relance du complément",
      triggers: [complementRequested],
      concurrency: ONE_PER_LEAD,
      cancelOn: [{ event: complementReceived, if: SAME_LEAD }],
      retries: 3,
      onFailure: onCollecteFailure(getDeps),
    },
    async ({ event, step }) =>
      handleComplementRequested({ leadId: leadIdOf(event.data), step: toStepTools(step), deps: getDeps() }),
  );

  const complementRecu = inngest.createFunction(
    {
      id: COLLECTE_FUNCTION_IDS.complementRecu,
      name: "Agent 1 — complément reçu",
      triggers: [complementReceived],
      concurrency: ONE_PER_LEAD,
      retries: 3,
      onFailure: onCollecteFailure(getDeps),
    },
    async ({ event, step }) =>
      handleComplementReceived({ leadId: leadIdOf(event.data), step: toStepTools(step), deps: getDeps() }),
  );

  const surveillance = inngest.createFunction(
    {
      id: COLLECTE_FUNCTION_IDS.surveillance,
      name: "Agent 1 — filet de sécurité",
      triggers: [{ cron: SURVEILLANCE_CRON }],
      // Deux passages ne se chevauchent jamais.
      concurrency: { limit: 1 },
      retries: 2,
      onFailure: onCollecteFailure(getDeps),
    },
    async ({ step }) => handleSurveillance({ step: toStepTools(step), deps: getDeps() }),
  );

  return [metaLeadgen, traiterLead, relanceComplement, complementRecu, surveillance] as const;
}
