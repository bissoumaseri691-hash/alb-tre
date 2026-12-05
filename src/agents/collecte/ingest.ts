import type { Db } from "@/db/types";
import { findLeadBySourceRef, ingestIncomingLead, type IncomingLead } from "@/lib/crm";
import { mapMetaLeadToIncoming, type LeadgenChange, type MetaGraphClient } from "@/lib/meta";
import { getSetting, withCompanyName } from "@/lib/settings";

/**
 * Entrée Meta Lead Ads (SPEC « Agent 1 », étape 1) : notification `leadgen` → lecture du lead
 * par l'API Graph → `IncomingLead` → enregistrement idempotent.
 *
 * - Rejeu du webhook : la demande existe déjà pour `(meta_lead_ads, leadgen_id)` ; rien n'est
 *   relu ni écrit (pas d'appel à l'API Graph).
 * - Consentement : Meta ne renvoie pas toujours la réponse à une case OBLIGATOIRE. Pour un
 *   formulaire listé dans `collecte.formulairesMetaConsentementObligatoire`, tout lead a forcément
 *   coché la case : le consentement est enregistré avec le texte exact du réglage
 *   `collecte.texteConsentementMeta` (nom de la société substitué), à la date de réception. Pour
 *   un autre formulaire sans réponse, le consentement reste absent (les messages seront bloqués
 *   et un humain tranchera).
 * - Erreur d'accès (`MetaPermissionError`) : levée telle quelle, non rejouable.
 *
 * L'émission de l'événement « lead reçu » revient à l'appelant (fonction Inngest), APRÈS cet
 * enregistrement : la base est la source de vérité.
 */

export type IngestMetaLeadDeps = { db: Db; graph: MetaGraphClient; now: () => Date };

/** Consentement à enregistrer pour un formulaire à case obligatoire (fonction pure). */
export function applyMandatoryMetaConsent(
  incoming: IncomingLead,
  opts: { mandatoryFormIds: readonly string[]; consentText: string; formId: string | null },
): IncomingLead {
  if (incoming.consent) return incoming;
  if (!opts.formId || !opts.mandatoryFormIds.includes(opts.formId)) return incoming;
  return { ...incoming, consent: { text: opts.consentText, channel: "meta_form", at: incoming.receivedAt } };
}

export async function ingestMetaLead(
  deps: IngestMetaLeadDeps,
  change: LeadgenChange,
): Promise<{ leadId: string; created: boolean }> {
  const { db } = deps;
  const existing = await findLeadBySourceRef(db, "meta_lead_ads", change.leadgenId);
  if (existing) return { leadId: existing.id, created: false };

  const metaLead = await deps.graph.fetchLead(change.leadgenId);
  const [collecte, societe] = await Promise.all([getSetting(db, "collecte"), getSetting(db, "societe")]);
  const consentText = withCompanyName(collecte.texteConsentementMeta, societe.nom);

  const mapped = mapMetaLeadToIncoming(metaLead, {
    mapping: collecte.correspondanceFormulaireMeta,
    consentText,
    pageId: change.pageId ?? null,
    receivedAt: deps.now(),
  });
  const incoming = applyMandatoryMetaConsent(mapped, {
    mandatoryFormIds: collecte.formulairesMetaConsentementObligatoire,
    consentText,
    formId: mapped.meta?.formId ?? change.formId ?? null,
  });

  const result = await ingestIncomingLead(db, incoming);
  return { leadId: result.lead.id, created: result.created };
}
