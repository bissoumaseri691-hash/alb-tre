/**
 * Valeurs de départ : réglages par défaut, zone desservie, modèles de messages.
 * Usage : pnpm db:seed  (lit .env.local s'il existe, puis DATABASE_URL)
 *
 * Idempotent : chaque fonction n'insère que ce qui manque et n'écrase jamais une
 * valeur modifiée dans « Réglages ». Peut être relancé sans risque.
 * Tout est fait dans une seule transaction : en cas d'erreur, rien n'est écrit.
 */
import { existsSync } from "node:fs";
import { count } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { Db } from "../src/db/types";
import { scrubText } from "../src/lib/observability/scrub";

// Chargé AVANT les modules de l'application (importés dynamiquement plus bas), pour que
// la lecture de l'environnement (src/lib/env.ts, mise en cache) voie .env.local.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

async function main(): Promise<void> {
  const [{ fullSchema }, { requireEnv }, settingsModule, geo, messaging] = await Promise.all([
    import("../src/db/full-schema"),
    import("../src/lib/env"),
    import("../src/lib/settings"),
    import("../src/lib/geo"),
    import("../src/lib/messaging"),
  ]);
  const { seedDefaultSettings, getSetting, SETTINGS_DEFAULTS } = settingsModule;
  const { settings, serviceAreas, templates } = fullSchema;

  const client = postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 1 });
  // Même construction que src/db/index.ts (getDb), sans le garde `server-only`.
  const db = drizzle(client, { schema: fullSchema }) as unknown as Db;

  try {
    const countRows = async () => {
      const [s] = await db.select({ n: count() }).from(settings);
      const [z] = await db.select({ n: count() }).from(serviceAreas);
      const [t] = await db.select({ n: count() }).from(templates);
      return { settings: s?.n ?? 0, zones: z?.n ?? 0, templates: t?.n ?? 0 };
    };

    const before = await countRows();
    await db.transaction(async (tx) => {
      await seedDefaultSettings(tx);
      await geo.seedDefaultServiceArea(tx);
      await messaging.seedDefaultTemplates(tx);
    });
    const after = await countRows();

    const line = (label: string, total: number, added: number) =>
      `  - ${label} : ${total} au total (${added > 0 ? `${added} ajouté(s)` : "rien à ajouter"})`;

    console.log("Valeurs de départ appliquées :");
    console.log(line("réglages", after.settings, after.settings - before.settings));
    console.log(line("zones desservies", after.zones, after.zones - before.zones));
    console.log(line("modèles de messages", after.templates, after.templates - before.templates));

    // Rappels utiles au premier lancement (aucune donnée personnelle affichée).
    const societe = await getSetting(db, "societe");
    const agents = await getSetting(db, "agents");
    const reminders: string[] = [];
    if (societe.nom === SETTINGS_DEFAULTS.societe.nom) {
      reminders.push("renseigner l'identité de la société (nom, SIRET, adresse, contact) dans Réglages ;");
    }
    if (agents.simulationGlobale) {
      reminders.push("le mode simulation global est ACTIVÉ : aucun message ne part tant qu'il n'est pas désactivé ;");
    }
    reminders.push("vérifier la zone desservie (dépôt, rayon) et faire approuver les modèles de messages.");
    console.log("\nÀ faire ensuite :");
    for (const r of reminders) console.log(`  - ${r}`);
  } finally {
    await client.end();
  }
}

main().catch((err: unknown) => {
  // Message seul : jamais la chaîne de connexion ni un secret.
  console.error("Échec de l'initialisation :", scrubText(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
