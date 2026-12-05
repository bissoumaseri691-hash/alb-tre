/**
 * Crée (ou met à jour) un compte du tableau de bord : compte Supabase Auth + ligne `users`.
 *
 * Usage (lit .env.local s'il existe) :
 *   pnpm user:create-owner -- --email dirigeant@exemple.fr --name "Prénom Nom"
 *   pnpm user:create-owner -- --email employe@exemple.fr --name "Prénom Nom" --role employe
 *
 * Options :
 *   --role proprietaire|employe   rôle (défaut : proprietaire)
 *   --invite                      email d'invitation Supabase au lieu d'un mot de passe temporaire
 *                                 (modèle « Invite user » à adapter, voir src/app/auth/callback/route.ts)
 *   --reset-password              compte existant : nouveau mot de passe temporaire
 *   --reset-mfa                   compte existant : supprime les facteurs MFA (téléphone perdu)
 *
 * Variables : NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, DATABASE_URL, APP_URL.
 * La clé secrète n'est jamais affichée ; le mot de passe temporaire est affiché UNE fois.
 */
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { fullSchema } from "@/db/full-schema";
import type { Db } from "@/db/types";
import { createSupabaseAdminClient } from "@/lib/auth/admin";
import { ProvisionOptionsSchema, provisionDashboardUser } from "@/lib/auth/provision";
import { maskEmail } from "@/lib/crm/normalize";
import { env, requireEnv } from "@/lib/env";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const HELP = `Usage : pnpm user:create-owner -- --email <email> [--name "Prénom Nom"] [--role proprietaire|employe] [--invite] [--reset-password] [--reset-mfa]`;

function readOptions() {
  // pnpm peut transmettre le séparateur « -- » tel quel : on l'ignore.
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const { values } = parseArgs({
    args,
    options: {
      email: { type: "string" },
      name: { type: "string" },
      role: { type: "string" },
      invite: { type: "boolean" },
      "reset-password": { type: "boolean" },
      "reset-mfa": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
    strict: true,
  });
  if (values.help) {
    console.log(HELP);
    process.exit(0);
  }
  const parsed = ProvisionOptionsSchema.safeParse({
    email: values.email,
    name: values.name,
    role: values.role,
    invite: values.invite,
    resetPassword: values["reset-password"],
    resetMfa: values["reset-mfa"],
  });
  if (!parsed.success) {
    throw new Error(`${parsed.error.issues.map((i) => i.message).join(" ")}\n${HELP}`);
  }
  return parsed.data;
}

async function main() {
  const options = readOptions();
  const client = postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 1 });
  try {
    const db = drizzle(client, { schema: fullSchema }) as unknown as Db;
    const admin = createSupabaseAdminClient();
    const result = await provisionDashboardUser({ admin: admin.auth.admin, db, appUrl: env().APP_URL }, options);

    const label = result.role === "proprietaire" ? "propriétaire" : "employé";
    console.log(`Compte ${label} prêt : ${maskEmail(options.email)} (id ${result.userId}).`);
    console.log(result.authUserCreated ? "- Compte Supabase Auth créé." : "- Compte Supabase Auth existant.");
    console.log(result.appUserCreated ? "- Ligne users créée." : "- Ligne users mise à jour (rôle, nom, compte actif).");
    for (const note of result.notes) console.log(`- ${note}`);
    if (result.mfaFactorsRemoved > 0) {
      console.log(`- ${result.mfaFactorsRemoved} facteur(s) MFA supprimé(s) : un nouvel enrôlement sera demandé.`);
    }
    if (result.invited) {
      console.log("- Email d'invitation envoyé : le lien mène au choix du mot de passe.");
    }
    if (result.temporaryPassword) {
      console.log("");
      console.log("Mot de passe temporaire (affiché une seule fois, à transmettre de vive voix) :");
      console.log(`  ${result.temporaryPassword}`);
      console.log("");
      console.log("À la première connexion : activation de la double authentification (propriétaire),");
      console.log("puis changement du mot de passe via « Mot de passe oublié » ou /mot-de-passe/nouveau.");
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  // Uniquement le message : jamais d'objet d'erreur complet (pourrait contenir des en-têtes).
  console.error(err instanceof Error ? err.message : "Erreur inconnue");
  process.exit(1);
});
