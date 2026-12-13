/**
 * Échec définitif de l'agent 2 (erreur non rejouable ou essais épuisés) : ligne rouge dans
 * l'écran Agents, événement sur la fiche, propriétaires prévenus. Ne lève jamais.
 */
import { eq } from "drizzle-orm";
import { contacts, leads } from "@/db/schema";
import { describeError, logAgentRun } from "@/lib/agents";
import { recordLeadEvent } from "@/lib/crm";
import { isUuid } from "@/lib/crm/utils";
import { notifyOwners } from "@/lib/notify";
import { DEVIS_EVENT_TYPES, quotePath } from "./journal";
import { DEVIS_ACTOR, DEVIS_AGENT, type DevisNotifyingDeps } from "./types";

export const DEVIS_FAILURE_STEP = "traitement";

export async function recordDevisFailure(deps: DevisNotifyingDeps, leadId: string | null, error: unknown): Promise<void> {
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
      agent: DEVIS_AGENT,
      step: DEVIS_FAILURE_STEP,
      leadId: lead?.id ?? null,
      status: "erreur",
      error: describeError(error),
      input: { leadId: lead?.id ?? null },
      createdAt: deps.now(),
    });
    if (lead) {
      await recordLeadEvent(db, {
        leadId: lead.id,
        type: DEVIS_EVENT_TYPES.erreurTraitement,
        data: { agent: DEVIS_AGENT, runId, erreur: error instanceof Error ? error.name : "Erreur", ref: `erreur:${runId}` },
        ...DEVIS_ACTOR,
      });
    }
    await notifyOwners(
      { db, telegram: deps.telegram, whatsapp: deps.whatsapp, appUrl: deps.appUrl, reportError: deps.reportError },
      { kind: "erreur_agent", firstName: lead?.firstName ?? null, service: lead?.service ?? null, path: lead ? quotePath(lead.id) : "/agents" },
    );
  } catch (err) {
    try {
      deps.reportError?.(err, { source: "devis.recordDevisFailure", leadId });
    } catch {
      // Le signalement ne doit jamais faire échouer l'appelant.
    }
  }
}
