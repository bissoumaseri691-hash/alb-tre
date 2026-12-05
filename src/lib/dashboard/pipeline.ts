import "server-only";
import { asc } from "drizzle-orm";
import { users } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { can, canEditLead, type CurrentUser } from "@/lib/auth";
import { PIPELINE_LIMIT, allowedNextStatuses, listLeadsForPipeline } from "@/lib/crm";
import {
  displayName,
  formatDistanceKm,
  formatRelativeTime,
  initials,
  leadSourceLabel,
  serviceLabel,
  EMPTY_VALUE,
} from "./format";
import type { PipelineCard, PipelineSearch } from "./pipeline-model";

export type PipelineAssignee = { id: string; name: string; initials: string };

export type PipelineData = {
  cards: PipelineCard[];
  /** Personnes à qui une demande peut être assignée (filtre du propriétaire) ; vide pour un employé. */
  assignees: PipelineAssignee[];
  /** Vrai si la liste a été tronquée à `PIPELINE_LIMIT` cartes. */
  truncated: boolean;
};

/**
 * Données du pipeline pour un utilisateur VÉRIFIÉ. Un employé ne voit que les demandes qui lui
 * sont assignées, quel que soit le filtre demandé (règle appliquée ici, pas dans l'interface).
 */
export async function loadPipeline(
  db: DbOrTx,
  user: Pick<CurrentUser, "id" | "role">,
  search: PipelineSearch,
  now: Date,
): Promise<PipelineData> {
  const seesAll = can(user, "leads:view_all");
  const [rows, people] = await Promise.all([
    listLeadsForPipeline(db, {
      source: search.source,
      segment: search.segment,
      search: search.q,
      assignedTo: seesAll ? search.assignee : user.id,
    }),
    db
      .select({ id: users.id, fullName: users.fullName, email: users.email, active: users.active })
      .from(users)
      .orderBy(asc(users.fullName), asc(users.email)),
  ]);

  const byId = new Map(people.map((p) => [p.id, p.fullName?.trim() || p.email]));

  const cards: PipelineCard[] = rows.map((row) => {
    const assigneeName = row.assignedTo ? byId.get(row.assignedTo) : undefined;
    const distance = formatDistanceKm(row.distanceKm);
    return {
      id: row.id,
      status: row.status,
      firstName: displayName({ firstName: row.firstName }, "Sans prénom"),
      service: serviceLabel(row.service),
      city: row.city,
      distance: distance === EMPTY_VALUE ? null : distance,
      age: formatRelativeTime(row.receivedAt, now),
      receivedAt: row.receivedAt.toISOString(),
      source: leadSourceLabel(row.source),
      missingCount: row.missingFields.length,
      assignee: assigneeName ? { name: assigneeName, initials: initials(assigneeName) } : null,
      targets: canEditLead(user, row) ? allowedNextStatuses(row.status, "humain") : [],
    };
  });

  return {
    cards,
    assignees: seesAll
      ? people
          .filter((p) => p.active)
          .map((p) => {
            const name = p.fullName?.trim() || p.email;
            return { id: p.id, name, initials: initials(name) };
          })
      : [],
    truncated: rows.length >= PIPELINE_LIMIT,
  };
}
