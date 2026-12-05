/**
 * Démonstration locale : `pnpm demo` — l'application complète sur cet ordinateur, SANS aucun
 * compte externe (ni Supabase, ni Inngest, ni fournisseur d'envoi).
 *
 * - base PGlite dans `.demo/data` (conservée d'une fois sur l'autre), servie sur 127.0.0.1 ;
 * - 17 demandes fictives (scripts/demo-data.ts), deux comptes : propriétaire et employé ;
 * - `next dev` lié à 127.0.0.1 avec la connexion de test (jamais active dans une application
 *   construite) ; le mode simulation reste activé : aucun message ne part.
 *
 * Options : --port 3000, --reset (repart de zéro), --as employe (connecté comme l'employé).
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DEMO_EMPLOYEE_EMAIL, DEMO_OWNER_EMAIL, seedDemo } from "./demo-data";
import { ROOT, demoEnv, isPortFree, openDemoDatabase, randomSecret, startNextDev, waitForHttp } from "./lib/demo-stack";

type Options = { port: number; reset: boolean; as: "proprietaire" | "employe" };

function parseArgs(argv: string[]): Options {
  const opts: Options = { port: 3000, reset: false, as: "proprietaire" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--reset") opts.reset = true;
    else if (arg === "--port") opts.port = Number(argv[++i]);
    else if (arg.startsWith("--port=")) opts.port = Number(arg.slice(7));
    else if (arg === "--as") opts.as = argv[++i] === "employe" ? "employe" : "proprietaire";
    else if (arg.startsWith("--as=")) opts.as = arg.slice(5) === "employe" ? "employe" : "proprietaire";
    else if (arg === "--") continue;
    else throw new Error(`Option inconnue : ${arg} (options : --port, --reset, --as employe)`);
  }
  if (!Number.isInteger(opts.port) || opts.port < 1024 || opts.port > 65535) throw new Error("--port : entre 1024 et 65535.");
  return opts;
}

const DEMO_DIR = path.join(ROOT, ".demo");
const DATA_DIR = path.join(DEMO_DIR, "data");
const SECRETS_FILE = path.join(DEMO_DIR, "secrets.json");

/** Secrets propres à la démonstration, conservés pour que les liens restent valables. */
function loadSecrets(): { tokenSigningSecret: string; optOutPepper: string } {
  if (existsSync(SECRETS_FILE)) return JSON.parse(readFileSync(SECRETS_FILE, "utf8"));
  const secrets = { tokenSigningSecret: randomSecret(), optOutPepper: randomSecret() };
  writeFileSync(SECRETS_FILE, JSON.stringify(secrets, null, 2), { mode: 0o600 });
  return secrets;
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.reset && existsSync(DEMO_DIR)) {
    rmSync(DATA_DIR, { recursive: true, force: true });
    console.log("Base de démonstration effacée.");
  }
  mkdirSync(DEMO_DIR, { recursive: true });

  if (!(await isPortFree(opts.port))) {
    throw new Error(`Le port ${opts.port} est déjà utilisé. Choisissez-en un autre : pnpm demo --port 3217`);
  }

  const secrets = loadSecrets();
  process.env.TOKEN_SIGNING_SECRET = secrets.tokenSigningSecret;
  process.env.OPT_OUT_PEPPER = secrets.optOutPepper;
  process.env.APP_ENV = "test";

  console.log("Préparation de la base de démonstration…");
  const database = await openDemoDatabase(DATA_DIR);
  const seeded = await seedDemo(database.db, { appUrl: `http://127.0.0.1:${opts.port}` });
  console.log(seeded.created > 0 ? `${seeded.created} demandes fictives ajoutées.` : "Données déjà présentes (rien d'ajouté).");

  const userId = opts.as === "employe" ? seeded.employeeId : seeded.ownerId;
  const next = startNextDev({
    port: opts.port,
    env: demoEnv({ databaseUrl: database.server.url, port: opts.port, userId, secrets }),
  });

  let stopping = false;
  const stop = async (code = 0) => {
    if (stopping) return;
    stopping = true;
    console.log("\nArrêt de la démonstration…");
    await next.stop();
    await database.close();
    process.exit(code);
  };
  process.on("SIGINT", () => void stop(0));
  process.on("SIGTERM", () => void stop(0));
  next.child.once("exit", () => void stop(1));

  // Les erreurs de next dev restent visibles.
  next.child.stderr?.on("data", (chunk: Buffer) => process.stderr.write(chunk));

  console.log("Démarrage de l'application (la première page met un peu de temps à se compiler)…");
  await next.ready;
  const url = `http://127.0.0.1:${opts.port}`;
  await waitForHttp(`${url}/pipeline`);

  console.log(`
────────────────────────────────────────────────────────────
  Démonstration prête : ${url}
  Connecté comme : ${opts.as === "employe" ? `l'employé (${DEMO_EMPLOYEE_EMAIL})` : `la propriétaire (${DEMO_OWNER_EMAIL})`}

  Ce qui marche : pipeline (glisser-déposer), fiches, notes, assignation,
  file « À valider », formulaire public ${url}/demande.

  Ce qui est simulé : aucun message ne part (mode simulation, aucun
  fournisseur configuré) ; les notifications Telegram sont ignorées.

  Traitement automatique des NOUVELLES demandes : il faut le serveur
  Inngest local (pnpm inngest:dev, dans un autre terminal, avec l'adresse
  ${url}/api/inngest) et une clé ANTHROPIC_API_KEY dans .env.local
  (vrai modèle, coût réel de quelques centimes).

  Toutes les données sont fictives. Repartir de zéro : pnpm demo --reset
  Arrêter : Ctrl+C
────────────────────────────────────────────────────────────
`);
}

main().catch((err) => {
  console.error(`Démonstration impossible : ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
