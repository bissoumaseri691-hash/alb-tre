import { APIError } from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { NonRetriableError } from "inngest";
import { ZodError } from "zod";
import { contacts, leads } from "@/db/schema";
import { isRetryableLlmError } from "@/lib/ai";
import { describeError, logAgentRun } from "@/lib/agents";
import {
  ContactNotFoundError,
  CrmValidationError,
  InvalidTransitionError,
  LeadNotFoundError,
  recordLeadEvent,
} from "@/lib/crm";
import { isUuid } from "@/lib/crm/utils";
import { NoActiveServiceAreaError } from "@/lib/geo";
import { MetaWebhookPayloadError } from "@/lib/meta";
import { ProviderConfigError, TemplateNotFoundError, TemplateRenderError } from "@/lib/messaging";
import { notifyOwners } from "@/lib/notify";
import { InvalidSettingError } from "@/lib/settings";
import { AGENTS_PATH, COLLECTE_EVENT_TYPES, leadPath } from "./journal";
import { COLLECTE_ACTOR, COLLECTE_AGENT, type NotifyingDeps } from "./types";

/**
 * Échecs du traitement d'une demande (SPEC « Fiabilité » : une erreur d'agent apparaît en rouge
 * dans l'écran Agents et un humain est prévenu).
 */

/** Erreurs qu'il est inutile de rejouer : la même entrée échouera de la même façon. */
const NON_RETRIABLE_CLASSES = [
  NonRetriableError, // dont MetaPermissionError (jeton expiré, permission manquante)
  ZodError,
  LeadNotFoundError,
  ContactNotFoundError,
  CrmValidationError,
  InvalidTransitionError,
  InvalidSettingError,
  NoActiveServiceAreaError,
  MetaWebhookPayloadError,
  TemplateNotFoundError,
  TemplateRenderError,
  ProviderConfigError,
] as const;

/**
 * Vrai si l'erreur est définitive : l'orchestrateur ne doit pas réessayer (il appelle alors
 * `recordProcessingFailure`). Une erreur de l'API du modèle n'est définitive que si son statut
 * ne se rejoue pas (400, 401, 403, 404…) ; panne réseau, 429 et 5xx se rejouent. Toute autre
 * erreur (base momentanément indisponible, géocodeur, fournisseur d'envoi) se rejoue.
 */
export function isNonRetriable(error: unknown): boolean {
  if (NON_RETRIABLE_CLASSES.some((cls) => error instanceof cls)) return true;
  if (error instanceof APIError) return !isRetryableLlmError(error);
  return false;
}

/** Étape journalisée dans `agent_runs` pour un échec du traitement. */
export const FAILURE_STEP = "traitement";

/**
 * Enregistre l'échec définitif du traitement d'une demande (appelée par le `onFailure` de la
 * fonction Inngest, ou après une erreur non rejouable) :
 * - ligne `agent_runs` au statut `erreur` (ligne rouge de l'écran Agents), message sans secret ;
 * - événement `erreur_traitement` sur la demande (nom de l'erreur seulement : pas de donnée
 *   personnelle dans l'historique) ;
 * - propriétaires prévenus (`erreur_agent`), avec le lien de la fiche ou de l'écran Agents.
 * Ne lève jamais d'erreur : un échec de l'enregistrement est remonté par `reportError`.
 */
export async function recordProcessingFailure(
  deps: NotifyingDeps,
  leadId: string | null,
  error: unknown,
): Promise<void> {
  const { db } = deps;
  try {
    let lead: { id: string; service: string | null; firstName: string | null } | null = null;
    if (leadId && isUuid(leadId)) {
      const [row] = await db
        .select({ id: leads.id, service: leads.service, firstName: contacts.firstName })
        .from(leads)
        .innerJoin(contacts, eq(contacts.id, leads.contactId))
        .where(eq(leads.id, leadId))
        .limit(1);
      lead = row ?? null;
    }

    const runId = await logAgentRun(db, {
      agent: COLLECTE_AGENT,
      step: FAILURE_STEP,
      leadId: lead?.id ?? null,
      status: "erreur",
      error: describeError(error),
      input: { leadId: lead?.id ?? null },
      createdAt: deps.now(),
    });

    if (lead) {
      await recordLeadEvent(db, {
        leadId: lead.id,
        type: COLLECTE_EVENT_TYPES.erreurTraitement,
        data: { runId, erreur: error instanceof Error ? error.name : "Erreur", ref: `erreur:${runId}` },
        ...COLLECTE_ACTOR,
      });
    }

    await notifyOwners(
      { db, telegram: deps.telegram, whatsapp: deps.whatsapp, appUrl: deps.appUrl, reportError: deps.reportError },
      {
        kind: "erreur_agent",
        firstName: lead?.firstName ?? null,
        service: lead?.service ?? null,
        path: lead ? leadPath(lead.id) : AGENTS_PATH,
      },
    );
  } catch (err) {
    try {
      deps.reportError?.(err, { source: "collecte.recordProcessingFailure", leadId });
    } catch {
      // Le signalement ne doit jamais faire échouer l'appelant.
    }
  }
}
