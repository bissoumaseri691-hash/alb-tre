import { Inngest, eventType } from "inngest";
import { z } from "zod";

/**
 * Client Inngest unique et catalogue des événements du système.
 * Chaque événement est écrit en base (lead_events) AVANT d'être émis : la base reste
 * la source de vérité, Inngest n'est que le transport et l'orchestrateur rejouable.
 *
 * Idempotence : pour tout événement issu d'une entrée externe, fournir un `id`
 * déterministe à `.create(data, { id })` (Inngest dédoublonne sur 24 h), en plus des
 * contraintes uniques en base.
 */
export const inngest = new Inngest({ id: "albatre" });

const uuid = z.uuid();

/** Webhook Meta `leadgen` reçu et signature vérifiée : il reste à récupérer le lead via l'API Graph. */
export const metaLeadgenReceived = eventType("collecte/meta.leadgen", {
  schema: z.object({
    leadgenId: z.string().min(1),
    pageId: z.string().optional(),
    formId: z.string().optional(),
    adId: z.string().optional(),
    adgroupId: z.string().optional(),
    createdTime: z.number().optional(),
  }),
});

/** Une demande vient d'être enregistrée en base (statut `nouveau`) : à qualifier. */
export const leadReceived = eventType("collecte/lead.recu", {
  schema: z.object({ leadId: uuid }),
});

/** Le message de complément vient d'être envoyé : planifie la relance unique à J+1. */
export const complementRequested = eventType("collecte/complement.demande", {
  schema: z.object({ leadId: uuid }),
});

/** Le client a rempli le mini-formulaire de complément : réévaluer la fiche. */
export const complementReceived = eventType("collecte/complement.recu", {
  schema: z.object({ leadId: uuid }),
});

/** Fiche complète et dans la zone : déclenche l'agent 2 (pré-devis, phase 2). */
export const leadQualified = eventType("collecte/lead.qualifie", {
  schema: z.object({ leadId: uuid }),
});

/** Une validation humaine vient d'être tranchée (file « À valider »). */
export const approvalDecided = eventType("validation/decision", {
  schema: z.object({ approvalId: uuid }),
});
