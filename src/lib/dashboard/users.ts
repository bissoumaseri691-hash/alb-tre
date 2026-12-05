/**
 * Réglages, onglet « Utilisateurs » (propriétaire, `settings:edit`) : liste des comptes et
 * modification du nom, du téléphone, de l'identifiant Telegram et de l'état actif.
 *
 * Les comptes sont CRÉÉS par `pnpm user:create-owner` (compte Supabase Auth + ligne `users`) :
 * l'écran ne crée ni ne supprime de compte et ne change pas les rôles. On ne peut pas se
 * désactiver soi-même, donc il reste toujours au moins un propriétaire actif.
 * Un compte désactivé est refusé à la requête suivante (`session-core` relit `users.active`).
 */
import "server-only";
import { and, asc, count, desc, eq, notInArray } from "drizzle-orm";
import { z } from "zod";
import { leads, users } from "@/db/schema";
import type { Db, DbOrTx } from "@/db/types";
import { can } from "@/lib/auth";
import { normalizePhone } from "@/lib/crm";
import { TERMINAL_LEAD_STATUSES, type UserRole } from "@/lib/domain";
import { actionError, actionErrorFromZod, actionOk, type ActionResult } from "./context";
import { FORBIDDEN, formObject, type Actor } from "./settings";
import { isValidTelegramChatId } from "./settings-model";

export type UserView = {
  id: string;
  email: string;
  fullName: string | null;
  role: UserRole;
  phone: string | null;
  telegramChatId: string | null;
  active: boolean;
  createdAt: Date;
  /** Demandes en cours (statut non terminal) assignées à ce compte. */
  openLeads: number;
};

/** Comptes du tableau de bord : propriétaires d'abord, actifs d'abord, puis par nom. */
export async function loadUsers(db: DbOrTx): Promise<UserView[]> {
  const [rows, assigned] = await Promise.all([
    db
      .select()
      .from(users)
      .orderBy(asc(users.role), desc(users.active), asc(users.fullName), asc(users.email)),
    db
      .select({ userId: leads.assignedTo, value: count() })
      .from(leads)
      .where(notInArray(leads.status, [...TERMINAL_LEAD_STATUSES]))
      .groupBy(leads.assignedTo),
  ]);
  const open = new Map(assigned.map((a) => [a.userId, Number(a.value)]));
  return rows.map((u) => ({
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    role: u.role,
    phone: u.phone,
    telegramChatId: u.telegramChatId,
    active: u.active,
    createdAt: u.createdAt,
    openLeads: open.get(u.id) ?? 0,
  }));
}

export const UserFormSchema = z.object({
  id: z.uuid({ error: "Compte inconnu." }),
  fullName: z.string().trim().max(100, "Nom : 100 caractères au plus.").default(""),
  phone: z
    .string()
    .trim()
    .max(30, "Téléphone : 30 caractères au plus.")
    .default("")
    .transform((v, ctx) => {
      if (v === "") return null;
      const phone = normalizePhone(v);
      if (!phone) {
        ctx.addIssue({ code: "custom", message: "Numéro de téléphone invalide." });
        return z.NEVER;
      }
      return phone;
    }),
  telegramChatId: z
    .string()
    .trim()
    .default("")
    .refine((v) => v === "" || isValidTelegramChatId(v), "Identifiant Telegram : un nombre (négatif pour un groupe).")
    .transform((v) => (v === "" ? null : v)),
  active: z
    .string()
    .optional()
    .transform((v) => v === "on"),
});

export async function saveUser(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const parsed = UserFormSchema.safeParse(formObject(form));
  if (!parsed.success) return actionErrorFromZod(parsed.error);
  const { id, fullName, phone, telegramChatId, active } = parsed.data;
  if (id === actor.id && !active) {
    return actionError("Vous ne pouvez pas désactiver votre propre compte.", { active: "Vous ne pouvez pas désactiver votre propre compte." });
  }

  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(users).where(eq(users.id, id)).for("update");
    if (!row) return actionError("Ce compte n'existe plus.");
    const next = { fullName: fullName === "" ? null : fullName, phone, telegramChatId, active };
    if (
      next.fullName === row.fullName &&
      next.phone === row.phone &&
      next.telegramChatId === row.telegramChatId &&
      next.active === row.active
    ) {
      return actionOk("Aucune modification.");
    }
    await tx.update(users).set(next).where(eq(users.id, id));

    if (row.active && !active) {
      const [open] = await tx
        .select({ value: count() })
        .from(leads)
        .where(and(eq(leads.assignedTo, id), notInArray(leads.status, [...TERMINAL_LEAD_STATUSES])));
      const n = Number(open?.value ?? 0);
      return actionOk(
        n > 0
          ? `Compte désactivé : il ne peut plus se connecter. ${n} demande${n > 1 ? "s" : ""} en cours lui ${n > 1 ? "restent assignées" : "reste assignée"} : réassignez-les depuis le pipeline.`
          : "Compte désactivé : il ne peut plus se connecter.",
      );
    }
    if (!row.active && active) return actionOk("Compte réactivé.");
    return actionOk("Compte enregistré.");
  });
}
