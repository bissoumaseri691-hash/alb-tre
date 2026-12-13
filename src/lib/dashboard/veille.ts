import "server-only";
/**
 * Écran « Veille B2B » : prospects du jour (agent 5) et décision humaine. L'agent ne contacte
 * personne : « À appeler » fait entrer le prospect dans le pipeline (« Qualifié », assigné à la
 * personne) ; « Écarter » le rejette avec un motif (gardé pour affiner les filtres).
 * « Vérifier dans l'annuaire » lit la fiche de l'entreprise (activité, effectif) ; une entreprise
 * opposée à la prospection, cessée ou exclue par les réglages est écartée d'office.
 */
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { contacts, leads } from "@/db/schema";
import type { Db, DbOrTx } from "@/db/types";
import { changeLeadStatus } from "@/lib/crm";
import { isUuid } from "@/lib/crm/utils";
import { VEILLE_SOURCES } from "@/lib/domain";
import { getSetting } from "@/lib/settings";
import { SCREENING_LABELS, annuaireUrl, fetchCompanyBySiren, screenCompany, type CompanyEnrichment, type CompanyLookupDeps } from "@/lib/veille/entreprises";

export type ProspectView = {
  id: string;
  source: "veille_boamp" | "veille_bodacc" | "veille_rnic";
  name: string;
  score: number | null;
  reason: string | null;
  summary: string | null;
  city: string | null;
  distanceKm: number | null;
  publishedAt: Date;
  deadline: string | null;
  url: string | null;
  windows: boolean;
  /** SIREN (sociétés et syndics) et lien vers leur fiche publique. */
  siren: string | null;
  annuaireUrl: string | null;
  /** Fiche de l'annuaire des entreprises, si elle a été lue. */
  company: { naf: string | null; nafLibelle: string | null; cible: boolean; effectif: string | null; categorie: string | null; luLe: string } | null;
};

function sirenOf(p: Record<string, unknown>, contactSiret: string | null): string | null {
  const raw = typeof p.siren === "string" ? p.siren : (contactSiret ?? "");
  const digits = raw.replace(/\D/g, "").slice(0, 9);
  return /^\d{9}$/.test(digits) ? digits : null;
}

export async function listProspects(db: DbOrTx, limit = 50): Promise<ProspectView[]> {
  const rows = await db
    .select({ lead: leads, company: contacts.companyName, siret: contacts.siret })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    // Commerces du secteur : réserve de l'agent (recherche d'email du matin), pas affichée ici.
    .where(and(inArray(leads.source, [...VEILLE_SOURCES]), ne(leads.source, "veille_sirene"), eq(leads.status, "nouveau")))
    .orderBy(desc(leads.score), desc(leads.receivedAt))
    .limit(limit);
  return rows.map(({ lead, company, siret }) => {
    const p = ((lead.rawPayload as { veille?: Record<string, unknown> }).veille ?? {}) as Record<string, unknown>;
    const siren = lead.source === "veille_boamp" ? null : sirenOf(p, siret);
    const e = (p.entreprise ?? null) as CompanyEnrichment | null;
    const reason = ((lead.extracted as { veille?: { raison?: unknown } } | null)?.veille?.raison ?? null) as string | null;
    return {
      id: lead.id,
      source: lead.source === "veille_boamp" || lead.source === "veille_rnic" ? lead.source : "veille_bodacc",
      name: company ?? "Sans nom",
      score: lead.score,
      reason: typeof reason === "string" ? reason : null,
      summary: lead.customerMessage,
      city: lead.city,
      distanceKm: lead.distanceKm,
      publishedAt: lead.receivedAt,
      deadline: typeof p.deadline === "string" ? p.deadline : null,
      url: typeof p.url === "string" && /^https:\/\/(www\.)?(boamp|bodacc)\.fr\//.test(p.url) ? p.url : null,
      windows: p.windows === true,
      siren,
      annuaireUrl: siren ? annuaireUrl(siren) : null,
      company: e ? { naf: e.naf, nafLibelle: e.nafLibelle, cible: e.nafVerdict === "cible", effectif: e.effectifLibelle, categorie: e.categorie, luLe: e.luLe } : null,
    };
  });
}

export class ProspectError extends Error {}

async function prospectLead(db: DbOrTx, leadId: string) {
  if (!isUuid(leadId)) throw new ProspectError("Prospect introuvable.");
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!lead || !VEILLE_SOURCES.includes(lead.source)) throw new ProspectError("Prospect introuvable.");
  if (lead.status !== "nouveau") throw new ProspectError("Ce prospect a déjà été traité.");
  return lead;
}

/** « À appeler » : le prospect entre dans le pipeline, assigné à la personne. */
export async function callProspect(db: Db, p: { leadId: string; userId: string }): Promise<void> {
  await db.transaction(async (tx) => {
    const lead = await prospectLead(tx, p.leadId);
    await changeLeadStatus(tx, { leadId: lead.id, to: "qualifie", actorType: "humain", actorId: p.userId });
    await tx.update(leads).set({ assignedTo: p.userId }).where(eq(leads.id, lead.id));
  });
}

/** « Écarter » : rejeté avec un motif (affinera les filtres). */
export async function dismissProspect(db: Db, p: { leadId: string; userId: string; reason: string }): Promise<void> {
  const reason = p.reason.trim();
  if (reason.length < 3) throw new ProspectError("Indiquez pourquoi ce prospect est écarté.");
  await db.transaction(async (tx) => {
    const lead = await prospectLead(tx, p.leadId);
    await changeLeadStatus(tx, { leadId: lead.id, to: "rejete", rejectionReason: "hors_service", detail: `Veille : ${reason.slice(0, 500)}`, actorType: "humain", actorId: p.userId });
  });
}

export type EnrichOutcome = { status: "enrichi"; nafLibelle: string | null } | { status: "ecarte"; reason: string } | { status: "inconnu" };

/**
 * « Vérifier dans l'annuaire » : lit la fiche de l'entreprise par son SIREN. Écartée d'office si
 * elle s'est opposée à la prospection commerciale, a cessé son activité, est un entrepreneur
 * individuel ou a une activité exclue (réglage `veille`). Une erreur de l'annuaire remonte
 * (`VeilleSourceError`, message lisible).
 */
export async function enrichProspect(db: Db, lookup: CompanyLookupDeps, p: { leadId: string; userId: string }): Promise<EnrichOutcome> {
  const lead = await prospectLead(db, p.leadId);
  if (lead.source === "veille_boamp") throw new ProspectError("Un acheteur public n'est pas dans l'annuaire des entreprises.");
  const [contact] = await db.select({ siret: contacts.siret }).from(contacts).where(eq(contacts.id, lead.contactId)).limit(1);
  const raw = (lead.rawPayload ?? {}) as { veille?: Record<string, unknown> };
  const siren = sirenOf(raw.veille ?? {}, contact?.siret ?? null);
  if (!siren) throw new ProspectError("Ce prospect n'a pas de numéro SIREN.");
  const facts = await fetchCompanyBySiren(lookup, siren);
  if (!facts) return { status: "inconnu" };
  const verdict = screenCompany(facts, await getSetting(db, "veille"));
  if (!verdict.keep) {
    const reason = SCREENING_LABELS[verdict.reason];
    await db.transaction(async (tx) => {
      await prospectLead(tx, lead.id);
      await changeLeadStatus(tx, { leadId: lead.id, to: "rejete", rejectionReason: "hors_service", detail: `Veille : écarté après lecture de l'annuaire — ${reason}`, actorType: "humain", actorId: p.userId });
    });
    return { status: "ecarte", reason };
  }
  const enrichment: CompanyEnrichment = { ...facts, nafVerdict: verdict.naf.verdict, nafLibelle: verdict.naf.libelle };
  await db
    .update(leads)
    .set({ rawPayload: { ...raw, veille: { ...(raw.veille ?? {}), entreprise: enrichment } } })
    .where(eq(leads.id, lead.id));
  return { status: "enrichi", nafLibelle: verdict.naf.libelle };
}
