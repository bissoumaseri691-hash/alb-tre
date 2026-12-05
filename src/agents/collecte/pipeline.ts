import { createHash } from "node:crypto";
import { getAgentControl } from "@/lib/agents";
import { applyDecision, buildQualificationInput, decideAndApplyStep } from "./apply";
import { isInboundLead, loadLeadContext } from "./context";
import { checkCollecteControl } from "./control";
import { decideQualification } from "./decide";
import { extractLeadStep } from "./extraction";
import { COLLECTE_EVENT_TYPES, leadPath, notifyOwnersOnce, recordLeadEventOnce } from "./journal";
import { geocodeLeadStep, hasRawLocation, isGeocoded } from "./location";
import { parseStoredExtraction } from "./schema";
import { COLLECTE_AGENT, type CollecteDeps, type ProcessLeadResult, type ReevaluateResult } from "./types";

/**
 * Enchaînement complet de l'agent 1 pour une demande, et reprise après complément.
 *
 * La fonction Inngest appelle chaque étape dans son propre `step.run` (contrôle, géocodage,
 * extraction, géocodage du lieu trouvé par l'IA, décision) ; `processLead` enchaîne les mêmes
 * étapes d'un seul tenant pour les tests et l'évaluation. Chaque étape est idempotente : relancer
 * `processLead` sur une demande déjà traitée ne renvoie ni message, ni événement, ni appel IA.
 */

/**
 * Traite une demande de bout en bout. Issues possibles :
 * - `rejete` / `a_completer` / `qualifie` (avec `reason` et `deferredUntil` éventuels) ;
 * - `humain` : la demande attend une personne (intention « autre », sortie IA invalide) ;
 * - `inchange` : agent arrêté, plafond IA atteint, demande déjà traitée par une personne…
 * Un message différé (plage horaire des SMS) n'est pas attendu : `deferredUntil` le signale.
 */
export async function processLead(deps: CollecteDeps, leadId: string): Promise<ProcessLeadResult> {
  const control = await checkCollecteControl(deps, leadId);
  if (!control.canRun) return { outcome: "inchange", reason: control.reason };

  // 1. Lieu saisi dans le formulaire (s'il y en a un).
  const firstGeocode = await geocodeLeadStep(deps, leadId);

  // 2. Extraction IA (un appel au plus), fusionnée avec la fiche.
  const extraction = await extractLeadStep(deps, leadId);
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

  // 3. Lieu trouvé par l'IA dans le texte libre, quand le formulaire n'en donnait pas.
  if (firstGeocode.status === "absent") await geocodeLeadStep(deps, leadId);

  // 4. Décision par le code, puis effets (statut, message, événements, notifications).
  return decideAndApplyStep(deps, leadId);
}

/** Empreinte courte des champs encore manquants (référence d'idempotence, sans donnée personnelle). */
function missingFingerprint(fields: readonly string[]): string {
  return createHash("sha256").update(fields.join(","), "utf8").digest("hex").slice(0, 12);
}

/**
 * Le client a répondu au mini-formulaire (événement « complément reçu ») : la fiche est
 * réévaluée SANS nouvel appel IA, à partir de l'extraction enregistrée et des champs mis à jour.
 *
 * - lieu modifié (les coordonnées ont été effacées par `updateLeadDetails`) : nouveau géocodage ;
 * - fiche complète et dans la zone → `qualifie` (accusé de réception, événement « lead
 *   qualifié ») ; lieu hors zone → `rejete` (refus poli) ;
 * - encore incomplète → reste `a_completer` SANS nouveau message au client (un seul message de
 *   complément, une seule relance) : l'historique le dit et l'équipe est prévenue pour appeler.
 * Une demande qui n'est plus « à compléter » n'est pas touchée (`inchange`).
 */
export async function reevaluateAfterComplement(deps: CollecteDeps, leadId: string): Promise<ReevaluateResult> {
  let ctx = await loadLeadContext(deps.db, leadId);
  if (!isInboundLead(ctx.lead)) return { outcome: "inchange", reason: "source_non_entrante" };
  if (ctx.lead.status !== "a_completer") return { outcome: "inchange", reason: `statut_${ctx.lead.status}` };

  const control = await getAgentControl(deps.db, COLLECTE_AGENT, deps.now());
  if (!control.canRun) return { outcome: "inchange", reason: control.enabled ? "plafond_ia_atteint" : "agent_arrete" };

  if (!isGeocoded(ctx.lead) && hasRawLocation(ctx.lead)) {
    await geocodeLeadStep(deps, leadId);
    ctx = await loadLeadContext(deps.db, leadId);
  }

  // La demande est « à compléter » : c'est une demande de prestation (décidé par l'agent ou par
  // une personne). Le doublon a été examiné lors de la première décision.
  const input = await buildQualificationInput(deps.db, ctx.lead, parseStoredExtraction(ctx.lead.extracted), {
    ignoreDuplicate: true,
  });
  const decision = decideQualification({ ...input, intention: "demande_prestation" });

  if (decision.outcome === "a_completer") {
    const { lead, contact } = ctx;
    await applyDecision(deps, ctx, decision, "a_completer");
    const ref = lead.complementReceivedAt
      ? `complement:${lead.complementReceivedAt.toISOString()}`
      : `champs:${missingFingerprint(decision.missingFields)}`;
    await recordLeadEventOnce(deps.db, {
      leadId: lead.id,
      type: COLLECTE_EVENT_TYPES.complementIncomplet,
      ref,
      data: { champsManquants: decision.missingFields },
    });
    await notifyOwnersOnce(deps, {
      leadId: lead.id,
      ref: `complement_incomplet:${ref}`,
      notification: {
        kind: "lead_a_completer",
        firstName: contact.firstName,
        service: lead.service,
        path: leadPath(lead.id),
      },
    });
    return { outcome: "a_completer", reason: "complement_incomplet" };
  }

  // `humain` est impossible ici (intention forcée) ; rejet ou qualification.
  const applied = await applyDecision(deps, ctx, decision, "a_completer");
  if (applied.outcome === "rejete" || applied.outcome === "qualifie" || applied.outcome === "inchange") {
    return {
      outcome: applied.outcome,
      ...(applied.reason ? { reason: applied.reason } : {}),
      ...(applied.deferredUntil ? { deferredUntil: applied.deferredUntil } : {}),
    };
  }
  return { outcome: "inchange", reason: applied.reason };
}
