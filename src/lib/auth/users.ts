/**
 * Comptes du tableau de bord (table `users`, id = auth.users.id de Supabase).
 * La ligne `users` porte le rôle et l'état actif : sans elle, aucune session n'est acceptée.
 */
import { eq } from "drizzle-orm";
import { users, type User } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import type { UserRole } from "@/lib/domain";

export async function findAppUserById(db: DbOrTx, id: string): Promise<User | null> {
  const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function findAppUserByEmail(db: DbOrTx, email: string): Promise<User | null> {
  const rows = await db
    .select()
    .from(users)
    .where(eq(users.email, email.trim().toLowerCase()))
    .limit(1);
  return rows[0] ?? null;
}

export class AppUserConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AppUserConflictError";
  }
}

export type UpsertAppUserInput = {
  id: string;
  email: string;
  fullName: string | null;
  role: UserRole;
};

/**
 * Crée ou met à jour la ligne `users` d'un compte Supabase (rôle, nom, compte réactivé).
 * Refuse si l'email est déjà rattaché à un AUTRE identifiant (compte Auth recréé) :
 * on ne réécrit jamais silencieusement un compte existant.
 */
export async function upsertAppUser(
  db: DbOrTx,
  input: UpsertAppUserInput,
): Promise<{ user: User; created: boolean }> {
  const email = input.email.trim().toLowerCase();
  const byEmail = await findAppUserByEmail(db, email);
  if (byEmail && byEmail.id !== input.id) {
    throw new AppUserConflictError(
      "Un autre compte (identifiant différent) utilise déjà cet email dans la table users.",
    );
  }
  const existing = byEmail ?? (await findAppUserById(db, input.id));
  const [user] = await db
    .insert(users)
    .values({ id: input.id, email, fullName: input.fullName, role: input.role, active: true })
    .onConflictDoUpdate({
      target: users.id,
      set: { email, fullName: input.fullName, role: input.role, active: true, updatedAt: new Date() },
    })
    .returning();
  return { user, created: existing === null };
}
