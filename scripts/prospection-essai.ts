/**
 * Essai immédiat de la prospection automatique (agent 5), sans attendre le passage du matin :
 * cherche des entreprises (prospects notés, puis commerces du secteur) jusqu'à UN brouillon
 * dans « À valider » (ou `--brouillons N`, 5 au plus). RIEN NE PART : l'envoi suit la
 * validation dans le CRM, par la boîte IONOS de la production.
 *
 * Mêmes garde-fous que le passage du matin (agent 5 allumé, plafond du jour, plafond IA,
 * une recherche par entreprise) ; chaque recherche web est journalisée avec son coût.
 *
 * Usage (base réelle, avec l'accord du dirigeant) :
 *   set -a; . ./.env.supabase.local; . ./.env.local; set +a
 *   APP_URL=https://albatre-nettoyage.fr pnpm prospection:essai -- [--brouillons 1] [--entreprises 6] [--activites 68.31Z,47.73Z]
 *
 * `--activites` : commerces de ces activités seulement (codes de la liste du réglage), sans
 * reprendre les prospects déjà notés.
 */
import { resolveMx } from "node:dns/promises";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { fullSchema } from "@/db/full-schema";
import type { Db } from "@/db/types";
import { createAnthropicLlmClient } from "@/lib/ai";
import { ProviderConfigError, type EmailProvider, type SmsProvider } from "@/lib/messaging";
import { collectLocalBusinesses } from "@/lib/veille/commerces";
import { planAutoProspection, searchAndPrepareProspectEmail, type EmailFinderDeps } from "@/lib/veille/email-finder";

function option(name: string, fallback: number, max: number): number {
  const i = process.argv.indexOf(`--${name}`);
  const n = i >= 0 ? Number(process.argv[i + 1]) : fallback;
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`--${name} : un entier de 1 à ${max}.`);
  return n;
}

/** Aucun envoi pendant l'essai : un envoi qui serait tenté échoue au lieu de passer pour parti. */
const noEmail: EmailProvider = {
  async send() {
    throw new ProviderConfigError("Essai : aucun envoi depuis ce script.");
  },
};
const noSms: SmsProvider = {
  async send() {
    throw new ProviderConfigError("Essai : aucun envoi depuis ce script.");
  },
};

async function main() {
  const drafts = option("brouillons", 1, 5);
  const companies = option("entreprises", 6, 16);
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL absente.");
  if (!process.env.APP_URL?.startsWith("https://")) throw new Error("APP_URL (adresse publique du site) obligatoire : elle est écrite dans l'email.");

  const sql = postgres(url, { max: 1, prepare: false });
  const db = drizzle(sql, { schema: fullSchema }) as unknown as Db;
  const now = () => new Date();
  const deps: EmailFinderDeps = {
    messaging: { db, email: noEmail, sms: noSms, prospectionEmail: noEmail, now },
    appUrl: process.env.APP_URL,
    // La boîte IONOS est branchée en production, où l'email partira après validation.
    mailboxReady: true,
    llm: createAnthropicLlmClient(),
    fetchPage: (u, init) => fetch(u, init),
    resolveMx: (domain) => resolveMx(domain),
    reportError: (err) => console.error("  erreur :", err instanceof Error ? err.message : err),
  };

  try {
    const plan = await planAutoProspection(deps);
    if (plan.status !== "ok") {
      console.log(`Rien à faire : ${plan.status}.`);
      return;
    }
    const i = process.argv.indexOf("--activites");
    const only = i >= 0 ? String(process.argv[i + 1] ?? "").split(",").map((c) => c.trim().toUpperCase()).filter(Boolean) : undefined;
    let leadIds = only ? [] : plan.leadIds.slice(0, companies);
    if (leadIds.length < companies) {
      const local = await collectLocalBusinesses({ db, fetch: (u, init) => fetch(u, init), now, reportError: deps.reportError }, companies - leadIds.length, only);
      console.log(`Commerces du secteur lus : ${local.newLeadIds.length} (pages : ${local.pages}, écartés : ${local.ecartees}${local.panne ? `, panne : ${local.panne}` : ""}).`);
      leadIds = [...leadIds, ...local.newLeadIds];
    }
    let prepared = 0;
    for (const [i, leadId] of leadIds.entries()) {
      if (prepared >= Math.min(drafts, plan.remaining)) break;
      const outcome = await searchAndPrepareProspectEmail(deps, leadId);
      console.log(`Entreprise ${i + 1} : ${outcome.status}`);
      if (outcome.status === "agent_arrete" || outcome.status === "plafond_ia_atteint" || outcome.status === "indisponible") break;
      if (outcome.status === "prepare") prepared += 1;
    }
    console.log(prepared > 0 ? `${prepared} brouillon(s) dans « À valider ».` : "Aucun email trouvé cette fois.");
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
