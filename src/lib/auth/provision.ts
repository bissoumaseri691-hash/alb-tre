/**
 * Création d'un compte du tableau de bord (script `pnpm user:create-owner`).
 * Logique testable : l'API d'administration Supabase et la base sont injectées.
 */
import { z } from "zod";
import { USER_ROLES, type UserRole } from "@/lib/domain";
import type { DbOrTx } from "@/db/types";
import { emailCallbackUrl } from "./flows";
import { generateTemporaryPassword } from "./password";
import type { AdminAuthPort } from "./ports";
import { AppUserConflictError, findAppUserByEmail, upsertAppUser } from "./users";

export const ProvisionOptionsSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Email invalide.")),
  name: z
    .string()
    .trim()
    .max(120, "Nom trop long (120 caractères maximum).")
    .optional()
    .transform((v) => (v ? v : null)),
  role: z.enum(USER_ROLES, "Rôle invalide : proprietaire ou employe.").default("proprietaire"),
  /** Envoie un email d'invitation au lieu d'afficher un mot de passe temporaire. */
  invite: z.boolean().default(false),
  /** Compte existant : génère un nouveau mot de passe temporaire. */
  resetPassword: z.boolean().default(false),
  /** Supprime les facteurs MFA (téléphone perdu) : un nouvel enrôlement sera exigé. */
  resetMfa: z.boolean().default(false),
});
export type ProvisionOptions = z.output<typeof ProvisionOptionsSchema>;

export type ProvisionResult = {
  userId: string;
  role: UserRole;
  authUserCreated: boolean;
  appUserCreated: boolean;
  invited: boolean;
  /** Affiché UNE fois par le script, jamais journalisé ailleurs. */
  temporaryPassword: string | null;
  mfaFactorsRemoved: number;
  notes: string[];
};

export class ProvisionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProvisionError";
  }
}

const PER_PAGE = 1000;
const MAX_PAGES = 100;

async function findAuthUserIdByEmail(admin: AdminAuthPort, email: string): Promise<string | null> {
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { data, error } = await admin.listUsers({ page, perPage: PER_PAGE });
    if (error) throw new ProvisionError(`Lecture des comptes Supabase impossible (${error.code ?? error.status ?? "erreur"}).`);
    const found = data.users.find((u) => u.email?.toLowerCase() === email);
    if (found) return found.id;
    if (data.users.length < PER_PAGE) return null;
  }
  return null;
}

function authFailure(action: string, error: { code?: string; status?: number; message: string }): ProvisionError {
  // Le message de Supabase ne contient pas de secret ; on préfère toutefois le code.
  return new ProvisionError(`${action} : ${error.code ?? error.message}`);
}

export async function provisionDashboardUser(
  deps: {
    admin: AdminAuthPort;
    db: DbOrTx;
    appUrl: string;
    generatePassword?: () => string;
  },
  options: ProvisionOptions,
): Promise<ProvisionResult> {
  const generate = deps.generatePassword ?? (() => generateTemporaryPassword());
  const notes: string[] = [];
  const email = options.email;

  let userId = await findAuthUserIdByEmail(deps.admin, email);
  const existingRow = await findAppUserByEmail(deps.db, email);
  if (existingRow && existingRow.id !== userId) {
    throw new AppUserConflictError(
      userId
        ? "La table users contient cet email avec un autre identifiant que le compte Supabase : corrigez manuellement avant de relancer."
        : "La table users contient cet email mais aucun compte Supabase ne lui correspond : supprimez ou corrigez la ligne avant de relancer.",
    );
  }

  let authUserCreated = false;
  let invited = false;
  let temporaryPassword: string | null = null;
  const metadata = options.name ? { full_name: options.name } : undefined;

  if (!userId) {
    if (options.invite) {
      const { data, error } = await deps.admin.inviteUserByEmail(email, {
        data: metadata,
        redirectTo: emailCallbackUrl(deps.appUrl),
      });
      if (error || !data?.user) throw authFailure("Invitation impossible", error ?? { message: "réponse vide" });
      userId = data.user.id;
      invited = true;
    } else {
      temporaryPassword = generate();
      const { data, error } = await deps.admin.createUser({
        email,
        password: temporaryPassword,
        email_confirm: true,
        user_metadata: metadata,
      });
      if (error || !data?.user) throw authFailure("Création du compte impossible", error ?? { message: "réponse vide" });
      userId = data.user.id;
    }
    authUserCreated = true;
  } else {
    notes.push("Compte Supabase existant conservé.");
    if (options.invite) notes.push("--invite ignoré : le compte existe déjà (utilisez --reset-password).");
    if (options.resetPassword) {
      temporaryPassword = generate();
      const { error } = await deps.admin.updateUserById(userId, { password: temporaryPassword });
      if (error) throw authFailure("Réinitialisation du mot de passe impossible", error);
    }
  }

  let mfaFactorsRemoved = 0;
  if (options.resetMfa && !authUserCreated) {
    const { data, error } = await deps.admin.mfa.listFactors({ userId });
    if (error || !data) throw authFailure("Lecture des facteurs MFA impossible", error ?? { message: "réponse vide" });
    for (const factor of data.factors) {
      const res = await deps.admin.mfa.deleteFactor({ id: factor.id, userId });
      if (res.error) throw authFailure("Suppression d'un facteur MFA impossible", res.error);
      mfaFactorsRemoved++;
    }
  }

  const { created } = await upsertAppUser(deps.db, {
    id: userId,
    email,
    // Sans --name, on conserve le nom déjà enregistré.
    fullName: options.name ?? existingRow?.fullName ?? null,
    role: options.role,
  });

  return {
    userId,
    role: options.role,
    authUserCreated,
    appUserCreated: created,
    invited,
    temporaryPassword,
    mfaFactorsRemoved,
    notes,
  };
}
