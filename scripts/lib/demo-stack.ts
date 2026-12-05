/**
 * Briques communes de la démonstration locale (`pnpm demo`) et du test de fumée (`pnpm smoke`) :
 * base PGlite (fichier ou mémoire) migrée et servie sur 127.0.0.1, `next dev` lancé avec la
 * connexion de test, arrêt propre de tous les processus.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fullSchema } from "@/db/full-schema";
import type { Db } from "@/db/types";
import { startPgliteServer, type PgliteServer } from "./pglite-server";

export const ROOT = path.resolve(import.meta.dirname, "../..");

export type DemoDatabase = { client: PGlite; db: Db; server: PgliteServer; close: () => Promise<void> };

/** Ouvre la base (dossier `dataDir`, ou mémoire si null), applique les migrations et la sert. */
export async function openDemoDatabase(dataDir: string | null): Promise<DemoDatabase> {
  const client = dataDir ? new PGlite(dataDir) : new PGlite();
  const db = drizzle(client, { schema: fullSchema }) as unknown as Db;
  await migrate(db as never, { migrationsFolder: path.join(ROOT, "drizzle") });
  const server = await startPgliteServer(client);
  return {
    client,
    db,
    server,
    close: async () => {
      await server.stop().catch(() => undefined);
      await client.close().catch(() => undefined);
    },
  };
}

/** Vrai si le port est libre sur 127.0.0.1. */
export function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });
}

/** Un port libre choisi par le système. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

export function randomSecret(): string {
  return randomBytes(24).toString("base64url");
}

/** Variables qui ne doivent jamais atteindre la démonstration (comptes réels, envois). */
const STRIPPED_KEYS = [
  "RESEND_API_KEY",
  "BREVO_API_KEY",
  "TELEGRAM_BOT_TOKEN",
  "META_PAGE_ACCESS_TOKEN",
  "SUPABASE_SECRET_KEY",
  "SENTRY_DSN",
  "NEXT_PUBLIC_SENTRY_DSN",
  "INNGEST_EVENT_KEY",
  "INNGEST_SIGNING_KEY",
  "EMAIL_REDIRECT_TO",
  "SMS_REDIRECT_TO",
];

export type DemoEnvInput = {
  databaseUrl: string;
  port: number;
  userId: string;
  secrets: { tokenSigningSecret: string; optOutPepper: string };
  extra?: Record<string, string>;
};

/**
 * Environnement de `next dev` : connexion de test (APP_ENV=test + E2E_AUTH_USER_ID, inactive
 * dans toute application construite), base locale, secrets propres à la démo, aucun compte.
 */
export function demoEnv(input: DemoEnvInput): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of STRIPPED_KEYS) delete env[key];
  return {
    ...env,
    APP_ENV: "test",
    NEXT_PUBLIC_APP_ENV: "test",
    E2E_AUTH_USER_ID: input.userId,
    DATABASE_URL: input.databaseUrl,
    DATABASE_POOL_MAX: "3",
    // PGlite : une seule session partagée ; pas de chargement de types par une autre connexion.
    DATABASE_FETCH_TYPES: "0",
    APP_URL: `http://127.0.0.1:${input.port}`,
    NEXT_PUBLIC_SUPABASE_URL: "https://demo.invalid",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "demo",
    TOKEN_SIGNING_SECRET: input.secrets.tokenSigningSecret,
    OPT_OUT_PEPPER: input.secrets.optOutPepper,
    INNGEST_DEV: "1",
    NEXT_TELEMETRY_DISABLED: "1",
    ...input.extra,
  };
}

export type NextDev = {
  child: ChildProcess;
  /** Résolue quand le serveur répond. */
  ready: Promise<void>;
  /** Toutes les lignes écrites par `next dev`. */
  output: string[];
  stop: () => Promise<void>;
};

/**
 * Lance `next dev` lié à 127.0.0.1 UNIQUEMENT : la connexion de test ne doit jamais être
 * joignable depuis le réseau.
 */
export function startNextDev(opts: { port: number; env: NodeJS.ProcessEnv; echo?: boolean }): NextDev {
  const bin = path.join(ROOT, "node_modules", ".bin", "next");
  const child = spawn(bin, ["dev", "-H", "127.0.0.1", "-p", String(opts.port)], {
    cwd: ROOT,
    env: opts.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output: string[] = [];
  let resolveReady: () => void;
  let rejectReady: (err: Error) => void;
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  const onChunk = (chunk: Buffer) => {
    for (const line of chunk.toString("utf8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      output.push(line);
      if (opts.echo) console.log(`  ${line}`);
      if (/Ready in/.test(line)) resolveReady();
      if (/EADDRINUSE|another instance of next dev|Unable to acquire lock/i.test(line)) {
        rejectReady(new Error(line.trim()));
      }
    }
  };
  child.stdout?.on("data", onChunk);
  child.stderr?.on("data", onChunk);
  child.once("exit", (code) => rejectReady(new Error(`next dev s'est arrêté (code ${code ?? "?"}).`)));

  return {
    child,
    ready,
    output,
    stop: () =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 5_000).unref();
      }),
  };
}

/** Attend que l'URL réponde (quel que soit le statut). Le premier appel compile la page. */
export async function waitForHttp(url: string, timeoutMs = 180_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    try {
      await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(120_000) });
      return;
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new Error(`Pas de réponse de ${url} : ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}
