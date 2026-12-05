/**
 * Contexte et garde-fous du tableau de bord (côté serveur uniquement).
 *
 * - `getDashboardContext()` : utilisateur vérifié, droits, identité de la société, mode
 *   simulation et nombre de validations en attente — lu une fois par requête (React `cache`),
 *   partagé entre la mise en page et les pages.
 * - `requireLeadAccess()` / `requirePermission()` : barrières à appeler EN PREMIER dans chaque
 *   page et chaque action serveur (avec `requireUser()` / `requireOwner()` de `@/lib/auth`).
 *   Le test `tests/dashboard/actions-auth.test.ts` échoue si une action serveur du tableau de
 *   bord ne commence pas par l'une de ces quatre barrières.
 * - `actionOk()` / `actionError()` : UNE seule forme de résultat pour toutes les actions.
 *
 * Les fonctions qui reçoivent `db` et `user` en paramètre portent la logique (testées avec
 * PGlite) ; les autres construisent les vraies dépendances (session, base) et les appellent.
 *
 * Composants client : ce fichier est réservé au serveur. N'en importer que des TYPES
 * (`import type { ActionResult } from "@/lib/dashboard/context"`).
 */
import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { count, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { approvals, leads, type Lead } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import {
  PERMISSIONS,
  can,
  canAccessLead,
  canEditLead,
  requireOwner,
  requireUser,
  type CurrentUser,
  type Permission,
} from "@/lib/auth";
import { getSetting } from "@/lib/settings";
import { resolveBrandColor } from "@/components/dashboard/brand";

// Les quatre barrières d'accès au même endroit : une action peut tout importer d'ici.
export { requireOwner, requireUser };

/** Page d'accueil du tableau de bord : destination quand un droit manque. */
export const DASHBOARD_HOME = "/pipeline";

// ---------------------------------------------------------------------------
// Contexte
// ---------------------------------------------------------------------------

export type DashboardCompany = {
  /** Nom commercial tel que réglé (`[NOM_SOCIETE]` tant qu'il n'est pas défini). */
  nom: string;
  /** Couleur principale VALIDÉE : « #rrggbb », ou la couleur neutre par défaut. */
  couleurPrincipale: string;
};

export type DashboardContext = {
  user: CurrentUser;
  /** Droits effectifs de l'utilisateur (à passer aux composants client à la place du rôle). */
  permissions: Permission[];
  company: DashboardCompany;
  /** Mode simulation global : aucun message n'est réellement envoyé. */
  simulationGlobale: boolean;
  /** Validations en attente ; toujours 0 pour qui ne peut pas décider. */
  pendingApprovals: number;
};

/** Droits effectifs d'un rôle, dans l'ordre de `PERMISSIONS`. */
export function permissionsOf(user: Pick<CurrentUser, "role">): Permission[] {
  return PERMISSIONS.filter((permission) => can(user, permission));
}

/** Nombre de demandes de validation en attente (requête propre à la coquille). */
export async function countPendingApprovals(db: DbOrTx): Promise<number> {
  const [row] = await db.select({ value: count() }).from(approvals).where(eq(approvals.status, "en_attente"));
  return Number(row?.value ?? 0);
}

/**
 * Charge le contexte pour un utilisateur DÉJÀ vérifié. La file de validation n'est comptée
 * que pour qui peut décider (`approvals:decide`) : un employé n'en voit rien.
 */
export async function loadDashboardContext(db: DbOrTx, user: CurrentUser): Promise<DashboardContext> {
  const [societe, agents, pendingApprovals] = await Promise.all([
    getSetting(db, "societe"),
    getSetting(db, "agents"),
    can(user, "approvals:decide") ? countPendingApprovals(db) : Promise.resolve(0),
  ]);
  return {
    user,
    permissions: permissionsOf(user),
    company: { nom: societe.nom.trim(), couleurPrincipale: resolveBrandColor(societe.couleurPrincipale) },
    simulationGlobale: agents.simulationGlobale,
    pendingApprovals,
  };
}

/**
 * Contexte du tableau de bord pour la requête en cours.
 * Exige un utilisateur actif (`requireUser()` : redirection vers /connexion ou le double
 * facteur sinon). Rendu à la requête uniquement : rien n'est prérendu ni mis en cache.
 */
export const getDashboardContext = cache(async (): Promise<DashboardContext> => {
  await connection();
  const user = await requireUser();
  return loadDashboardContext(getDb(), user);
});

// ---------------------------------------------------------------------------
// Barrières d'accès
// ---------------------------------------------------------------------------

/** Même format que la colonne `uuid` de Postgres : évite une erreur SQL sur un identifiant mal formé. */
const LeadIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

/**
 * La demande, si elle existe ET que l'utilisateur y a accès (`canAccessLead`) ; sinon `null`.
 * `leadId` vient de l'URL ou d'un formulaire : il est validé ici, jamais supposé correct.
 */
export async function findAccessibleLead(
  db: DbOrTx,
  user: Pick<CurrentUser, "id" | "role">,
  leadId: unknown,
): Promise<Lead | null> {
  const id = LeadIdSchema.safeParse(leadId);
  if (!id.success) return null;
  const [lead] = await db.select().from(leads).where(eq(leads.id, id.data)).limit(1);
  if (!lead || !canAccessLead(user, lead)) return null;
  return lead;
}

export type LeadAccess = {
  user: CurrentUser;
  lead: Lead;
  /** Vrai si l'utilisateur peut aussi MODIFIER cette demande (`canEditLead`). */
  canEdit: boolean;
};

/**
 * Barrière d'une page ou d'une action portant sur UNE demande : utilisateur actif, demande
 * existante et accessible (le propriétaire voit tout, un employé ses demandes assignées).
 * Sinon page 404 — la même réponse que pour une demande inexistante : on ne révèle pas
 * l'existence d'une demande à qui n'y a pas accès.
 *
 * Accepte directement une valeur de formulaire : `await requireLeadAccess(formData.get("leadId"))`.
 */
export async function requireLeadAccess(leadId: unknown): Promise<LeadAccess> {
  const user = await requireUser();
  const lead = await findAccessibleLead(getDb(), user, leadId);
  if (!lead) notFound();
  return { user, lead, canEdit: canEditLead(user, lead) };
}

/**
 * Barrière d'une page ou d'une action réservée à un droit précis : utilisateur actif ET droit
 * accordé à son rôle, sinon retour au pipeline (l'utilisateur retrouve son espace).
 */
export async function requirePermission(permission: Permission): Promise<CurrentUser> {
  const user = await requireUser();
  if (!can(user, permission)) redirect(DASHBOARD_HOME);
  return user;
}

// ---------------------------------------------------------------------------
// Résultat des actions serveur
// ---------------------------------------------------------------------------

export type ActionSuccess = { ok: true; message?: string };
export type ActionFailure = { ok: false; error: string; fieldErrors?: Record<string, string> };

/** Forme UNIQUE du résultat de toutes les actions serveur du tableau de bord. */
export type ActionResult = ActionSuccess | ActionFailure;

/** État d'un formulaire piloté par `useActionState` : `null` avant le premier envoi. */
export type ActionState = ActionResult | null;

/** Succès ; `message` (facultatif) est affiché tel quel à l'utilisateur. */
export function actionOk(message?: string): ActionSuccess {
  return message ? { ok: true, message } : { ok: true };
}

/**
 * Échec. `error` est affiché tel quel à l'utilisateur : phrase en français, sans détail
 * technique ni donnée personnelle. `fieldErrors` associe un message à un champ (clé = attribut
 * `name` du champ).
 */
export function actionError(error: string, fieldErrors?: Record<string, string>): ActionFailure {
  return fieldErrors && Object.keys(fieldErrors).length > 0 ? { ok: false, error, fieldErrors } : { ok: false, error };
}

/** Message général par défaut d'un formulaire invalide. */
export const INVALID_FORM_MESSAGE = "Certains champs sont à corriger.";

/**
 * Convertit une erreur Zod en erreurs par champ : premier message de chaque champ, la clé
 * étant le premier segment du chemin (`surfaceM2`, `adresse`…). Les erreurs sans champ
 * (validation globale) sont ignorées ici : les mettre dans le message général.
 */
export function zodFieldErrors(error: z.ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const [first] = issue.path;
    if (typeof first !== "string" && typeof first !== "number") continue;
    const field = String(first);
    // `Object.hasOwn` : un champ nommé « toString » ne doit pas être pris pour déjà présent.
    if (field === "__proto__" || Object.hasOwn(fieldErrors, field)) continue;
    fieldErrors[field] = issue.message;
  }
  return fieldErrors;
}

/** Échec de validation d'un formulaire : `actionError(message, zodFieldErrors(error))`. */
export function actionErrorFromZod(error: z.ZodError, message: string = INVALID_FORM_MESSAGE): ActionFailure {
  return actionError(message, zodFieldErrors(error));
}
