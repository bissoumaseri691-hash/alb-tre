/**
 * Sauvegarde de la base et test de restauration (`src/lib/backup`, `docs/deploiement.md` §6-7).
 *
 *   pnpm db:backup -- --verifier
 *       Lit toute la base (DATABASE_URL), la restaure dans une base Postgres EN MÉMOIRE (PGlite,
 *       migrations du dépôt) et compare chaque table. N'écrit RIEN sur le disque.
 *
 *   pnpm db:backup -- --sortie sauvegardes/albatre-2026-12-05.albsav
 *       Écrit une sauvegarde chiffrée (BACKUP_PASSPHRASE, 16 caractères au moins), puis la relit,
 *       la déchiffre et la restaure en mémoire pour prouver qu'elle est utilisable.
 *
 *   pnpm db:backup -- --restaurer-test sauvegardes/albatre-2026-12-05.albsav
 *       Test de restauration trimestriel d'un fichier : déchiffrement, restauration en mémoire,
 *       comparaison. Rien n'est écrit, la vraie base n'est pas touchée.
 *
 * N'affiche que des noms de tables et des nombres de lignes, jamais une donnée.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  if (i < 0) return null;
  return process.argv[i + 1] ?? "";
}

async function main(): Promise<number> {
  const [backup, testing, fullSchema] = await Promise.all([
    import("../src/lib/backup"),
    import("../src/db/testing"),
    import("../src/db/full-schema"),
  ]);
  type Db = Parameters<typeof backup.dumpDatabase>[0];

  /** Restaure en mémoire et compare aux empreintes attendues ; 0 si identique. */
  async function restoreInMemory(data: Parameters<typeof backup.restoreDatabase>[1], expected: ReturnType<typeof backup.fingerprint>) {
    const started = Date.now();
    const t = await testing.createTestDb();
    try {
      await backup.restoreDatabase(t.db, data);
      const again = backup.fingerprint(await backup.dumpDatabase(t.db));
      const diff = backup.compareFingerprints(expected, again);
      for (const [name, fp] of Object.entries(expected)) console.log(`  ${diff.includes(name) ? "✗" : "✓"} ${name.padEnd(16)} ${fp.rows} ligne(s)`);
      console.log(`Restauration en mémoire : ${Math.round((Date.now() - started) / 100) / 10} s.`);
      if (diff.length) {
        console.error(`ÉCHEC : ${diff.length} table(s) différente(s) après restauration : ${diff.join(", ")}.`);
        return 1;
      }
      console.log("Restauration vérifiée : toutes les tables sont identiques.");
      return 0;
    } finally {
      await t.close();
    }
  }

  const restoreFile = arg("--restaurer-test");
  if (restoreFile !== null) {
    if (!restoreFile || !existsSync(restoreFile)) {
      console.error("Fichier de sauvegarde introuvable.");
      return 2;
    }
    const data = backup.reviveBackup(backup.decryptBackup(readFileSync(restoreFile), process.env.BACKUP_PASSPHRASE ?? ""));
    console.log(`Sauvegarde du ${data.createdAt}.`);
    return restoreInMemory(data, backup.fingerprint(data));
  }

  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL manquante.");
    return 2;
  }
  const output = arg("--sortie");
  if (output === null && !process.argv.includes("--verifier")) {
    console.error("Usage : pnpm db:backup -- --verifier | --sortie <fichier> | --restaurer-test <fichier>");
    return 2;
  }
  if (output !== null && (!output || existsSync(output))) {
    console.error("Indiquez un fichier de sortie qui n'existe pas encore (une sauvegarde n'en écrase jamais une autre).");
    return 2;
  }

  const client = postgres(url, { prepare: false, max: 1 });
  let data;
  try {
    data = await backup.dumpDatabase(drizzle(client, { schema: fullSchema.fullSchema }) as unknown as Db);
  } finally {
    await client.end();
  }
  const expected = backup.fingerprint(data);
  console.log(`Base lue : ${Object.values(expected).reduce((n, f) => n + f.rows, 0)} ligne(s) dans ${Object.keys(expected).length} tables.`);

  if (output) {
    const file = backup.encryptBackup(data, process.env.BACKUP_PASSPHRASE ?? "");
    writeFileSync(output, file, { mode: 0o600, flag: "wx" });
    console.log(`Sauvegarde chiffrée écrite (${Math.round(file.length / 1024)} Ko). Relecture et restauration de contrôle…`);
    const reread = backup.reviveBackup(backup.decryptBackup(readFileSync(output), process.env.BACKUP_PASSPHRASE ?? ""));
    return restoreInMemory(reread, expected);
  }
  return restoreInMemory(data, expected);
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : "Erreur inattendue.");
    process.exit(1);
  });
