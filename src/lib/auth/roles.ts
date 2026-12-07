/**
 * Politique d'accès (pure, sans dépendance serveur) — utilisable aussi dans l'interface
 * pour masquer des boutons. L'interface n'est jamais la barrière : chaque action et
 * route serveur revérifie avec `can()` / `canAccessLead()` après `requireUser()`.
 *
 * SPEC « Rôles » :
 * - Propriétaire : tout (avec double facteur obligatoire, géré par la session).
 * - Employé : leads qui lui sont assignés, appels, interventions et photos ; il ne peut
 *   ni modifier la grille, ni valider une pub ou un budget.
 * - Agenda (ajout du 7 décembre 2026) : propriétaire et employés (dont les assistants à
 *   distance) voient tous les créneaux de l'équipe ; un employé ne modifie que les rendez-vous
 *   qu'il a notés ou qu'il assure (`canManageAppointment`, src/lib/agenda).
 */
import type { UserRole } from "@/lib/domain";
import type { CurrentUser } from "./types";

export const PERMISSIONS = [
  "leads:view_all",
  "leads:view_assigned",
  "leads:edit",
  "leads:assign",
  "approvals:decide",
  "settings:edit",
  "pricing:edit",
  "agents:toggle",
  "templates:approve",
  "ads:decide",
  "jobs:manage",
  /** Export et suppression des données d'un contact (droits d'accès et d'effacement, RGPD). */
  "contacts:rgpd",
  /** Saisir une demande à la main (client qui appelle, partenaire, copropriété…). */
  "leads:create",
  /** Agenda partagé de l'équipe : voir tous les créneaux, noter et déplacer des rendez-vous. */
  "agenda:manage",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/**
 * Matrice des droits par rôle. Une permission absente est refusée.
 * `leads:edit` pour l'employé ne vaut que pour SES leads : toujours combiner avec
 * `canAccessLead()` (voir `canEditLead()`).
 */
export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  proprietaire: PERMISSIONS,
  employe: ["leads:view_assigned", "leads:edit", "leads:create", "jobs:manage", "agenda:manage"],
};

export function can(user: Pick<CurrentUser, "role">, permission: Permission): boolean {
  const granted = ROLE_PERMISSIONS[user.role];
  return granted !== undefined && granted.includes(permission);
}

/** Le propriétaire voit tous les leads ; un employé uniquement ceux qui lui sont assignés. */
export function canAccessLead(user: Pick<CurrentUser, "id" | "role">, lead: { assignedTo: string | null }): boolean {
  if (can(user, "leads:view_all")) return true;
  return can(user, "leads:view_assigned") && lead.assignedTo !== null && lead.assignedTo === user.id;
}

/** Modifier un lead : droit d'édition ET accès à ce lead précis. */
export function canEditLead(user: Pick<CurrentUser, "id" | "role">, lead: { assignedTo: string | null }): boolean {
  return can(user, "leads:edit") && canAccessLead(user, lead);
}
