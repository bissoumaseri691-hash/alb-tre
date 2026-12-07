/**
 * Purge RGPD automatique (SPEC « Conformité » : conservation limitée, purge mensuelle ; « Journal :
 * conservation 12 mois »). Durées annoncées dans la politique de confidentialité
 * (`src/app/(public)/confidentialite/policy.ts`) : les changer ici, c'est changer la politique.
 *
 * 1. Candidatures d'emploi et spams (toutes les demandes du contact rejetées pour ce motif) :
 *    contact supprimé un mois après le rejet.
 * 2. Contact sans aucune activité depuis 3 ans (dernier contact, demande, devis, intervention,
 *    message — la date la plus récente compte) :
 *    - aucun devis numéroté → tout est supprimé (comme le bouton RGPD de la fiche) ;
 *    - au moins un devis numéroté → ANONYMISÉ : la numérotation continue des devis et les
 *      statistiques de prix restent justes, mais plus rien n'identifie la personne (nom,
 *      coordonnées, adresse, messages, historique, photos, texte libre, identifiants Meta).
 *      Les pièces comptables vivent dans le logiciel de facturation (politique : 10 ans).
 * 3. Journaux de plus de 12 mois : `agent_runs` et messages internes sans demande ni contact
 *    (email du matin).
 *
 * Les empreintes d'opposition (`opt_outs`) ne sont jamais purgées : une personne qui s'est
 * opposée reste protégée.
 */
import { and, eq, inArray, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { agentRuns, appointments, approvals, capiEvents, contacts, jobs, leadEvents, leads, messages, quotes } from "@/db/schema";
import type { Db } from "@/db/types";
import { ERASE_MESSAGES, eraseContactData, inventory, type EraseDeps } from "./index";

export const PROSPECT_RETENTION_MONTHS = 36;
export const LOG_RETENTION_MONTHS = 12;
/** Candidatures d'emploi et spams reçus par le formulaire. */
export const JUNK_RETENTION_DAYS = 30;
export const JUNK_REJECTION_REASONS = ["candidature", "spam"] as const;
export const PURGE_BATCH_SIZE = 25;

export type PurgeDeps = EraseDeps & { now: () => Date };

export type PurgeAction = "supprimer" | "anonymiser";
export type PurgeReason = "indesirable" | "inactif";
export type PurgeCandidate = { contactId: string; action: PurgeAction; reason: PurgeReason };

export function monthsBefore(now: Date, months: number): Date {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
}

function iso(d: Date): string {
  return d.toISOString();
}

/** Date de la dernière activité connue du contact (la plus récente de toutes). */
const lastActivity = sql`greatest(
  ${contacts.createdAt}, ${contacts.updatedAt}, ${contacts.lastContactAt},
  (select max(greatest(l.updated_at, l.received_at, l.closed_at)) from leads l where l.contact_id = ${contacts.id}),
  (select max(greatest(q.updated_at, q.validated_at)) from quotes q join leads l on l.id = q.lead_id where l.contact_id = ${contacts.id}),
  (select max(greatest(j.updated_at, j.scheduled_at, j.completed_at)) from jobs j join leads l on l.id = j.lead_id where l.contact_id = ${contacts.id}),
  (select max(greatest(a.updated_at, a.ends_at)) from appointments a join leads l on l.id = a.lead_id where l.contact_id = ${contacts.id}),
  (select max(m.created_at) from messages m left join leads l on l.id = m.lead_id where m.contact_id = ${contacts.id} or l.contact_id = ${contacts.id})
)`;

// Nom de colonne qualifié écrit en clair : dans la liste du SELECT, Drizzle omet le nom de la table.
const hasNumberedQuote = sql<boolean>`exists (select 1 from quotes q join leads l on l.id = q.lead_id where l.contact_id = "contacts"."id" and q.number is not null)`;

/** Contacts à purger maintenant, au plus `limit`, sans ceux de `exclude` (échecs du passage en cours). */
export async function findContactsToPurge(
  deps: Pick<PurgeDeps, "db" | "now">,
  opts: { limit?: number; exclude?: readonly string[] } = {},
): Promise<PurgeCandidate[]> {
  const now = deps.now();
  const limit = opts.limit ?? PURGE_BATCH_SIZE;
  const notExcluded = opts.exclude?.length ? [notInArray(contacts.id, [...opts.exclude])] : [];
  const junkCutoff = new Date(now.getTime() - JUNK_RETENTION_DAYS * 86_400_000);
  const reasons = sql.join(
    JUNK_REJECTION_REASONS.map((r) => sql`${r}`),
    sql`, `,
  );

  const junk = await deps.db
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      and(
        ...notExcluded,
        isNull(contacts.anonymizedAt),
        sql`exists (select 1 from leads l where l.contact_id = ${contacts.id})`,
        // Toutes ses demandes sont des candidatures ou des spams rejetés depuis plus d'un mois.
        sql`not exists (select 1 from leads l where l.contact_id = ${contacts.id} and not coalesce(
          l.status = 'rejete' and l.rejection_reason::text in (${reasons}) and coalesce(l.closed_at, l.updated_at) < ${iso(junkCutoff)}::timestamptz,
          false))`,
        sql`not exists (select 1 from quotes q join leads l on l.id = q.lead_id where l.contact_id = ${contacts.id})`,
      ),
    )
    .orderBy(contacts.createdAt)
    .limit(limit);
  const candidates: PurgeCandidate[] = junk.map((r) => ({ contactId: r.id, action: "supprimer", reason: "indesirable" }));
  if (candidates.length >= limit) return candidates;

  const seen = [...(opts.exclude ?? []), ...candidates.map((c) => c.contactId)];
  const inactive = await deps.db
    .select({ id: contacts.id, keep: hasNumberedQuote })
    .from(contacts)
    .where(
      and(
        ...(seen.length ? [notInArray(contacts.id, seen)] : []),
        isNull(contacts.anonymizedAt),
        sql`${lastActivity} < ${iso(monthsBefore(now, PROSPECT_RETENTION_MONTHS))}::timestamptz`,
      ),
    )
    .orderBy(contacts.createdAt)
    .limit(limit - candidates.length);
  for (const r of inactive) {
    candidates.push({ contactId: r.id, action: r.keep ? "anonymiser" : "supprimer", reason: "inactif" });
  }
  return candidates;
}

/** Ce qui n'identifie plus personne dans le contenu figé d'un devis. */
export const ANONYMOUS_CLIENT = { nom: "Client anonymisé", societe: null, siret: null, adresseIntervention: null } as const;

function stripQuoteInputs(inputs: Record<string, unknown>): Record<string, unknown> {
  const document = inputs.document;
  if (!document || typeof document !== "object") return inputs;
  return { ...inputs, document: { ...(document as Record<string, unknown>), client: { ...ANONYMOUS_CLIENT } } };
}

export type ContactAnonymization = { contactId: string; leadIds: string[]; photoPaths: string[] };

/**
 * Anonymise le contact et ses demandes dans UNE transaction (contact verrouillé). `null` si le
 * contact n'existe pas ou l'est déjà (rejouable). Garde : type de client, commune, service,
 * segment, source et campagne, statuts et dates, devis (lignes, montants, numéro, motif de
 * modification), interventions sans photos. Ne touche pas au stockage : renvoie les chemins.
 */
export async function anonymizeContactData(db: Db, contactId: string, now: Date): Promise<ContactAnonymization | null> {
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ id: contacts.id, anonymizedAt: contacts.anonymizedAt })
      .from(contacts)
      .where(eq(contacts.id, contactId))
      .for("update");
    if (!locked || locked.anonymizedAt) return null;
    const inv = await inventory(tx, contactId);
    const { leadIds, messageIds, quoteIds } = inv;

    if (leadIds.length) await tx.delete(agentRuns).where(inArray(agentRuns.leadId, leadIds));
    const linkedApprovals = [
      ...(leadIds.length ? [inArray(approvals.leadId, leadIds)] : []),
      ...(messageIds.length ? [and(eq(approvals.objectType, "message"), inArray(approvals.objectId, messageIds))] : []),
      ...(quoteIds.length ? [and(eq(approvals.objectType, "quote"), inArray(approvals.objectId, quoteIds))] : []),
    ];
    if (linkedApprovals.length) await tx.delete(approvals).where(or(...linkedApprovals));
    if (messageIds.length) await tx.delete(messages).where(inArray(messages.id, messageIds));

    if (leadIds.length) {
      await tx.delete(leadEvents).where(inArray(leadEvents.leadId, leadIds));
      await tx.delete(capiEvents).where(inArray(capiEvents.leadId, leadIds));
      await tx
        .update(leads)
        .set({
          // Identifiant Meta ou du formulaire : remplacé (la contrainte d'unicité reste satisfaite).
          sourceRef: sql`'anonyme:' || ${leads.id}::text`,
          rawPayload: {},
          extracted: null,
          customerMessage: null,
          statusReasonDetail: null,
          desiredDateText: null,
          photos: [],
          addressRaw: null,
          addressLabel: null,
          lat: null,
          lng: null,
          distanceKm: null,
          updatedAt: now,
        })
        .where(inArray(leads.id, leadIds));
      await tx
        .update(jobs)
        .set({ photosBefore: [], photosAfter: [], photoReuseConsent: false, photoReuseConsentAt: null, updatedAt: now })
        .where(inArray(jobs.leadId, leadIds));
      // Rendez-vous de l'agenda : titre, lieu et notes sont du texte libre sur la personne.
      await tx.delete(appointments).where(inArray(appointments.leadId, leadIds));
      const quoteRows = await tx.select({ id: quotes.id, inputs: quotes.inputs }).from(quotes).where(inArray(quotes.leadId, leadIds));
      for (const q of quoteRows) {
        await tx
          .update(quotes)
          .set({ inputs: stripQuoteInputs(q.inputs), coverMessage: null, pdfPath: null, updatedAt: now })
          .where(eq(quotes.id, q.id));
      }
    }

    await tx
      .update(contacts)
      .set({
        firstName: null,
        lastName: null,
        companyName: null,
        siret: null,
        email: null,
        emailNormalized: null,
        phone: null,
        phoneE164: null,
        addressRaw: null,
        addressLabel: null,
        lat: null,
        lng: null,
        distanceKm: null,
        consentAt: null,
        consentText: null,
        consentChannel: null,
        oppositionAt: null,
        anonymizedAt: now,
        updatedAt: now,
      })
      .where(eq(contacts.id, contactId));
    return { contactId, leadIds, photoPaths: inv.photoPaths };
  });
}

export type PurgeOutcome = "supprime" | "anonymise" | "deja_fait" | "echec";

/** Un contact : photos retirées du stockage d'abord (un échec n'efface rien), puis la base. */
export async function purgeContact(deps: PurgeDeps, candidate: PurgeCandidate): Promise<PurgeOutcome> {
  if (candidate.action === "supprimer") {
    const erased = await eraseContactData(deps, candidate.contactId);
    if (erased.ok) return "supprime";
    // Contact déjà effacé (rejeu) : rien à faire. Échec du stockage : déjà signalé.
    return erased.error === ERASE_MESSAGES.notFound ? "deja_fait" : "echec";
  }

  const before = await inventory(deps.db, candidate.contactId);
  if (deps.storage.configured && before.photoPaths.length > 0) {
    try {
      await deps.storage.remove(before.photoPaths);
    } catch (err) {
      deps.report(err, { source: "rgpd.purge.photos", contactId: candidate.contactId });
      return "echec";
    }
  }
  const done = await anonymizeContactData(deps.db, candidate.contactId, deps.now());
  if (!done) return "deja_fait";
  const leftover = deps.storage.configured
    ? done.photoPaths.filter((p) => !before.photoPaths.includes(p))
    : done.photoPaths;
  if (leftover.length > 0) {
    if (deps.storage.configured) {
      try {
        await deps.storage.remove(leftover);
        return "anonymise";
      } catch (err) {
        deps.report(err, { source: "rgpd.purge.photos", contactId: candidate.contactId, photoPaths: leftover });
        return "anonymise";
      }
    }
    deps.report(new Error("Purge RGPD : photos restées dans un stockage non configuré"), {
      source: "rgpd.purge.photos",
      contactId: candidate.contactId,
      photoPaths: leftover,
    });
  }
  return "anonymise";
}

export type PurgeCounts = { supprimes: number; anonymises: number; indesirables: number; echecs: number };

export const EMPTY_PURGE_COUNTS: PurgeCounts = { supprimes: 0, anonymises: 0, indesirables: 0, echecs: 0 };

export type PurgeBatchResult = { counts: PurgeCounts; failed: string[]; more: boolean };

/** Un lot de contacts. `more` : le lot était plein, il en reste peut-être. */
export async function purgeBatch(deps: PurgeDeps, opts: { exclude?: readonly string[]; limit?: number } = {}): Promise<PurgeBatchResult> {
  const limit = opts.limit ?? PURGE_BATCH_SIZE;
  const candidates = await findContactsToPurge(deps, { limit, exclude: opts.exclude });
  const counts = { ...EMPTY_PURGE_COUNTS };
  const failed: string[] = [];
  for (const c of candidates) {
    let outcome: PurgeOutcome;
    try {
      outcome = await purgeContact(deps, c);
    } catch (err) {
      deps.report(err, { source: "rgpd.purge", contactId: c.contactId });
      outcome = "echec";
    }
    if (outcome === "echec") {
      counts.echecs += 1;
      failed.push(c.contactId);
    } else if (outcome === "anonymise") counts.anonymises += 1;
    else if (outcome === "supprime") {
      if (c.reason === "indesirable") counts.indesirables += 1;
      else counts.supprimes += 1;
    }
  }
  return { counts, failed, more: candidates.length >= limit };
}

export type LogPurgeResult = { agentRuns: number; messages: number };

/** Journaux de plus de 12 mois : exécutions des agents, messages internes sans demande ni contact. */
export async function purgeOldLogs(db: Db, now: Date): Promise<LogPurgeResult> {
  const cutoff = monthsBefore(now, LOG_RETENTION_MONTHS);
  const runs = await db.delete(agentRuns).where(lt(agentRuns.createdAt, cutoff)).returning({ id: agentRuns.id });
  const internal = await db
    .delete(messages)
    .where(and(isNull(messages.leadId), isNull(messages.contactId), lt(messages.createdAt, cutoff)))
    .returning({ id: messages.id });
  return { agentRuns: runs.length, messages: internal.length };
}
