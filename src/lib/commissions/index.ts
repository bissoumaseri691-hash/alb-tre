/**
 * Rémunération des assistantes (demande du dirigeant, 8 décembre 2026).
 *
 * Règle : la personne qui suit une demande touche un pourcentage du prix hors taxes de la
 * prestation (réglage `remuneration` : taux courant, taux « gros chantier » à partir d'un seuil),
 * UNE fois, quand la première prestation de la demande est effectuée. Un client en entretien
 * régulier ne compte donc qu'à son premier passage.
 *
 * - Le montant vient du devis (lui-même sorti du moteur de prix) et d'un calcul entier, en
 *   centimes : aucune somme n'est saisie ni produite autrement.
 * - Acquis = une ligne `commissions`, figée (taux et montant du jour), écrite dans la même
 *   transaction que « intervention terminée ». La contrainte unique sur la demande garantit
 *   qu'une prestation rejouée ou un second passage n'ajoute rien.
 * - À venir = estimation, recalculée à l'affichage, pour les interventions planifiées.
 * - Seul un compte « employé » actif est rémunéré : jamais le propriétaire.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { commissions, contacts, jobs, leads, quotes, users, type Commission, type Job } from "@/db/schema";
import type { Db, DbOrTx } from "@/db/types";
import { can } from "@/lib/auth/roles";
import type { CurrentUser } from "@/lib/auth/types";
import { recordLeadEvent } from "@/lib/crm";
import { getSetting, type SettingValue } from "@/lib/settings";

export type CommissionRules = Pick<SettingValue<"remuneration">, "tauxBp" | "seuilGrosChantierCents" | "tauxGrosChantierBp">;

export const COMMISSION_EVENT_TYPE = "remuneration_acquise";

/** Taux et somme pour un prix hors taxes donné. Arrondi au centime le plus proche (0,5 vers le haut). */
export function commissionFor(baseCents: number, rules: CommissionRules): { rateBp: number; amountCents: number } {
  if (!Number.isSafeInteger(baseCents) || baseCents <= 0) return { rateBp: 0, amountCents: 0 };
  const rateBp = baseCents >= rules.seuilGrosChantierCents ? rules.tauxGrosChantierBp : rules.tauxBp;
  return { rateBp, amountCents: Math.floor((baseCents * rateBp + 5000) / 10_000) };
}

/** Prix hors taxes retenu pour un devis : le montant validé par le dirigeant, sinon le total calculé. */
function quoteBase(quote: { finalHtCents: number | null; totalHtCents: number | null } | undefined): number | null {
  const base = quote?.finalHtCents ?? quote?.totalHtCents ?? null;
  return base !== null && base > 0 ? base : null;
}

/**
 * À appeler DANS la transaction qui termine une intervention. Enregistre la somme acquise si la
 * rémunération est active, que la demande est suivie par un employé actif, qu'elle a un devis
 * chiffré et qu'aucune somme n'a déjà été acquise pour elle. Sinon ne fait rien et renvoie `null`.
 */
export async function recordCommissionForJob(tx: DbOrTx, job: Pick<Job, "id" | "leadId" | "quoteId">, now: Date): Promise<Commission | null> {
  const rules = await getSetting(tx, "remuneration");
  if (!rules.active) return null;

  // Verrou sur la demande : deux interventions terminées au même instant n'écrivent qu'une somme.
  const [lead] = await tx
    .select({ id: leads.id, assignedTo: leads.assignedTo, service: leads.service, city: leads.city, contactId: leads.contactId })
    .from(leads)
    .where(eq(leads.id, job.leadId))
    .limit(1)
    .for("update");
  if (!lead?.assignedTo) return null;
  const [person] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, lead.assignedTo), eq(users.active, true), eq(users.role, "employe")))
    .limit(1);
  if (!person) return null;
  const [already] = await tx.select({ id: commissions.id }).from(commissions).where(eq(commissions.leadId, lead.id)).limit(1);
  if (already) return null;

  // Devis de l'intervention ; à défaut, le dernier devis validé de la demande.
  const [quote] = job.quoteId
    ? await tx.select({ finalHtCents: quotes.finalHtCents, totalHtCents: quotes.totalHtCents }).from(quotes).where(eq(quotes.id, job.quoteId)).limit(1)
    : await tx
        .select({ finalHtCents: quotes.finalHtCents, totalHtCents: quotes.totalHtCents })
        .from(quotes)
        .where(and(eq(quotes.leadId, lead.id), inArray(quotes.status, ["valide", "envoye", "accepte"])))
        .orderBy(desc(quotes.version))
        .limit(1);
  const baseCents = quoteBase(quote);
  if (baseCents === null) return null;
  const { rateBp, amountCents } = commissionFor(baseCents, rules);
  if (amountCents <= 0) return null;

  const [contact] = lead.city ? [] : await tx.select({ city: contacts.city }).from(contacts).where(eq(contacts.id, lead.contactId)).limit(1);
  const [row] = await tx
    .insert(commissions)
    .values({ userId: person.id, leadId: lead.id, jobId: job.id, service: lead.service, city: lead.city ?? contact?.city ?? null, baseCents, rateBp, amountCents, earnedAt: now, createdAt: now })
    .returning();
  await recordLeadEvent(tx, {
    leadId: lead.id,
    type: COMMISSION_EVENT_TYPE,
    data: { commissionId: row.id, tauxBp: rateBp, montantCents: amountCents },
    actorType: "systeme",
  });
  return row;
}

// ---------------------------------------------------------------------------
// Lecture
// ---------------------------------------------------------------------------

type Actor = Pick<CurrentUser, "id" | "role">;

/** Voir les sommes de toute l'équipe et les noter payées : le propriétaire. */
export function canManageCommissions(actor: Pick<CurrentUser, "role">): boolean {
  return can(actor, "settings:edit");
}

export type EarnedCommission = {
  id: string;
  service: string | null;
  city: string | null;
  baseCents: number;
  rateBp: number;
  amountCents: number;
  earnedAt: Date;
  paidAt: Date | null;
  /** Fiche de la demande, tant qu'elle existe. */
  leadId: string | null;
};

export type PendingCommission = {
  jobId: string;
  leadId: string;
  service: string | null;
  city: string | null;
  scheduledAt: Date | null;
  baseCents: number;
  rateBp: number;
  amountCents: number;
};

export type PersonCommissions = {
  userId: string;
  name: string;
  /** Prestations planifiées, pas encore effectuées : estimation au taux du jour. */
  pending: PendingCommission[];
  /** Sommes acquises, la plus récente d'abord. */
  earned: EarnedCommission[];
  totals: { pendingCents: number; dueCents: number; paidCents: number };
};

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/**
 * Sommes par personne. Le propriétaire voit tous les employés actifs (et quiconque a déjà une
 * somme) ; un employé ne voit que lui. Règle appliquée ici, pas dans l'écran.
 */
export async function loadCommissions(db: DbOrTx, actor: Actor): Promise<{ active: boolean; rules: CommissionRules; people: PersonCommissions[] }> {
  const rules = await getSetting(db, "remuneration");
  const all = canManageCommissions(actor);

  const earnedRows = await db
    .select()
    .from(commissions)
    .where(all ? undefined : eq(commissions.userId, actor.id))
    .orderBy(desc(commissions.earnedAt), desc(commissions.id));

  // Interventions ouvertes des demandes suivies par un employé, sans somme déjà acquise.
  const pendingRows = rules.active
    ? await db
        .select({
          jobId: jobs.id,
          leadId: leads.id,
          userId: leads.assignedTo,
          service: leads.service,
          city: sql<string | null>`coalesce(${leads.city}, ${contacts.city})`,
          scheduledAt: jobs.scheduledAt,
          finalHtCents: quotes.finalHtCents,
          totalHtCents: quotes.totalHtCents,
        })
        .from(jobs)
        .innerJoin(leads, eq(leads.id, jobs.leadId))
        .innerJoin(contacts, eq(contacts.id, leads.contactId))
        .innerJoin(users, and(eq(users.id, leads.assignedTo), eq(users.active, true), eq(users.role, "employe")))
        .innerJoin(quotes, eq(quotes.id, jobs.quoteId))
        .leftJoin(commissions, eq(commissions.leadId, leads.id))
        .where(and(inArray(jobs.status, ["planifie", "en_cours"]), isNull(commissions.id), all ? undefined : eq(leads.assignedTo, actor.id)))
        .orderBy(asc(jobs.scheduledAt), asc(jobs.id))
    : [];

  const team = await db
    .select({ id: users.id, fullName: users.fullName, email: users.email, role: users.role, active: users.active })
    .from(users)
    .orderBy(asc(users.fullName), asc(users.email));

  const seenLeads = new Set<string>();
  const pendingByUser = new Map<string, PendingCommission[]>();
  for (const row of pendingRows) {
    const base = quoteBase(row);
    // Premier passage seulement : une demande ne compte qu'une fois, pour sa première intervention.
    if (!row.userId || base === null || seenLeads.has(row.leadId)) continue;
    seenLeads.add(row.leadId);
    const list = pendingByUser.get(row.userId) ?? [];
    list.push({ jobId: row.jobId, leadId: row.leadId, service: row.service, city: row.city, scheduledAt: row.scheduledAt, baseCents: base, ...commissionFor(base, rules) });
    pendingByUser.set(row.userId, list);
  }

  const people = team
    .filter((u) => (all ? (u.role === "employe" && u.active) || earnedRows.some((c) => c.userId === u.id) : u.id === actor.id))
    .map((u): PersonCommissions => {
      const earned = earnedRows.filter((c) => c.userId === u.id);
      const pending = pendingByUser.get(u.id) ?? [];
      return {
        userId: u.id,
        name: u.fullName?.trim() || u.email,
        pending,
        earned: earned.map((c) => ({ id: c.id, service: c.service, city: c.city, baseCents: c.baseCents, rateBp: c.rateBp, amountCents: c.amountCents, earnedAt: c.earnedAt, paidAt: c.paidAt, leadId: c.leadId })),
        totals: {
          pendingCents: sum(pending.map((p) => p.amountCents)),
          dueCents: sum(earned.filter((c) => !c.paidAt).map((c) => c.amountCents)),
          paidCents: sum(earned.filter((c) => c.paidAt).map((c) => c.amountCents)),
        },
      };
    });

  return { active: rules.active, rules, people };
}

/** Note comme payées toutes les sommes acquises et encore dues d'une personne. Renvoie le total noté. */
export async function markCommissionsPaid(db: Db, actor: Actor, userId: string, now: Date = new Date()): Promise<{ count: number; totalCents: number }> {
  if (!canManageCommissions(actor)) throw new Error("Action réservée au propriétaire.");
  const rows = await db
    .update(commissions)
    .set({ paidAt: now, paidBy: actor.id })
    .where(and(eq(commissions.userId, userId), isNull(commissions.paidAt)))
    .returning({ amountCents: commissions.amountCents });
  return { count: rows.length, totalCents: sum(rows.map((r) => r.amountCents)) };
}
