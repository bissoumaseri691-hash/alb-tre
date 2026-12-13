/**
 * Câblage Inngest de l'agent 5 : chaque matin (5 h 30 UTC), collecte, une étape de
 * notation par nouveau prospect, puis digest. Sorties d'étapes : identifiants et compteurs.
 */
import { resolveMx } from "node:dns/promises";
import { createRuntimeDeps, type RuntimeDeps } from "@/inngest/deps";
import { inngest } from "@/inngest/client";
import { toStepTools, type StepTools } from "@/inngest/steps";
import { isSmtpConfigured, senderAddress } from "@/lib/messaging";
import { createImapMailboxReader, isImapConfigured } from "@/lib/messaging/imap";
import { env } from "@/lib/env";
import { notifyOwners, type NotifyDeps } from "@/lib/notify";
import { captureError } from "@/lib/observability";
import { collectLocalBusinesses } from "@/lib/veille/commerces";
import { planAutoProspection, searchAndPrepareProspectEmail, type EmailFinderDeps } from "@/lib/veille/email-finder";
import type { FetchLike } from "@/lib/veille/sources";
import { prepareDueProspectFollowUps, type ProspectFollowUpDeps } from "@/lib/veille/prospection-followup";
import { recordProspectReplies, type ReplyDeps } from "@/lib/veille/replies";
import { collectProspects, collectSyndics, scoreProspect, sendDigest, type CollectResult, type VeilleDeps } from "./run";

export const VEILLE_FUNCTION_ID = "veille-quotidienne";
/**
 * 5 h 30 UTC : 6 h 30 l'hiver, 7 h 30 l'été à Paris. Volontairement sans préfixe de fuseau
 * (« TZ=… ») : sa prise en charge par Inngest n'a pas pu être vérifiée, et une syntaxe refusée
 * bloquerait la synchronisation de toutes les fonctions.
 */
export const VEILLE_CRON = "30 5 * * *";

/** Copropriétés : le 1er de chaque mois, 6 h UTC (le registre est mis à jour chaque trimestre). */
export const COPROS_FUNCTION_ID = "veille-coproprietes";
export const COPROS_CRON = "0 6 1 * *";

export async function handleDailyVeille(p: { step: StepTools; deps: VeilleDeps }) {
  return collectScoreDigest(p, () => collectProspects(p.deps));
}

export async function handleMonthlyCopros(p: { step: StepTools; deps: VeilleDeps }) {
  return collectScoreDigest(p, () => collectSyndics(p.deps));
}

async function collectScoreDigest(p: { step: StepTools; deps: VeilleDeps }, collect: () => Promise<CollectResult>) {
  const collected = await p.step.run("collecte", collect);
  if (collected.status !== "ok") return { statut: collected.status };
  let scored = 0;
  for (const leadId of collected.newLeadIds) {
    const r = await p.step.run(`notation-${leadId}`, () => scoreProspect(p.deps, leadId));
    if (r.status === "ok") scored += 1;
  }
  const { digest } = await p.step.run("digest", () => sendDigest(p.deps, collected.newLeadIds));
  return { statut: "ok", nouveaux: collected.newLeadIds.length, notes: scored, digest, sources: collected.sources };
}

export function createCoprosFunction(getDeps: () => RuntimeDeps = createRuntimeDeps) {
  return inngest.createFunction(
    {
      id: COPROS_FUNCTION_ID,
      name: "Agent 5 — syndics de copropriétés (mensuel)",
      triggers: [{ cron: COPROS_CRON }],
      concurrency: { limit: 1 },
      retries: 2,
      onFailure: async ({ error }) => {
        captureError(error, { source: COPROS_FUNCTION_ID });
      },
    },
    async ({ step }) => handleMonthlyCopros({ step: toStepTools(step), deps: veilleDeps(getDeps()) }),
  );
}

function veilleDeps(d: RuntimeDeps): VeilleDeps {
  return { db: d.db, llm: d.llm, geocoder: d.geocoder, fetch: (url, init) => fetch(url, init), telegram: d.telegram, whatsapp: d.whatsapp, appUrl: d.appUrl, now: d.now, reportError: d.reportError };
}

export function createVeilleFunction(getDeps: () => RuntimeDeps = createRuntimeDeps) {
  return inngest.createFunction(
    {
      id: VEILLE_FUNCTION_ID,
      name: "Agent 5 — veille B2B quotidienne",
      triggers: [{ cron: VEILLE_CRON }],
      concurrency: { limit: 1 },
      retries: 2,
      onFailure: async ({ error }) => {
        captureError(error, { source: VEILLE_FUNCTION_ID });
      },
    },
    async ({ step }) => handleDailyVeille({ step: toStepTools(step), deps: veilleDeps(getDeps()) }),
  );
}

/**
 * Prospection par email, du lundi au vendredi à 7 h UTC (8 h l'hiver, 9 h l'été à Paris) :
 * 1. relances dues (prioritaires dans le plafond du jour) ;
 * 2. prospects à chercher (syndics, sociétés nouvelles), puis, s'il reste de la place, commerces
 *    déjà installés autour du dépôt lus dans l'annuaire des entreprises ;
 * 3. recherche de l'email sur le site de l'entreprise, une étape par entreprise (durée bornée),
 *    brouillons dans « À valider » jusqu'au plafond du jour ;
 * 4. un message Telegram (nombre et lien seulement).
 */
export const PROSPECT_FOLLOW_UP_FUNCTION_ID = "prospection-quotidienne";
export const PROSPECT_FOLLOW_UP_CRON = "0 7 * * 1-5";

export type DailyProspectionDeps = EmailFinderDeps &
  ProspectFollowUpDeps & {
    notify: NotifyDeps;
    /** Lecture de l'annuaire des entreprises (commerces du secteur). */
    fetchDirectory: FetchLike;
    /** Attente injectée (tests) ; par défaut un vrai délai. */
    sleep?: (ms: number) => Promise<void>;
  };

export async function handleProspectFollowUps(p: { step: StepTools; deps: DailyProspectionDeps }) {
  const result = await p.step.run("relances", () => prepareDueProspectFollowUps(p.deps));
  const plan = await p.step.run("candidats", () => planAutoProspection(p.deps));
  let leadIds = plan.leadIds as string[];
  let commerces = 0;
  if (plan.status === "ok" && plan.commerces > 0) {
    const local = await p.step.run("commerces", () =>
      collectLocalBusinesses(
        { db: p.deps.messaging.db, fetch: p.deps.fetchDirectory, now: p.deps.messaging.now, sleep: p.deps.sleep, reportError: p.deps.reportError },
        plan.commerces,
      ),
    );
    commerces = local.newLeadIds.length;
    leadIds = [...leadIds, ...local.newLeadIds];
  }
  let nouveaux = 0;
  let cherches = 0;
  for (const leadId of leadIds) {
    if (nouveaux >= plan.remaining) break;
    const outcome = await p.step.run(`email-${leadId}`, () => searchAndPrepareProspectEmail(p.deps, leadId));
    if (outcome.status === "agent_arrete" || outcome.status === "plafond_ia_atteint") break;
    cherches += 1;
    if (outcome.status === "prepare") nouveaux += 1;
  }
  const prepared = result.relances + result.dernieres + nouveaux;
  if (prepared > 0) {
    await p.step.run("notifier", () => notifyOwners(p.deps.notify, { kind: "validation_requise", count: prepared, path: "/a-valider" }));
  }
  return { ...result, recherche: plan.status, commerces, cherches, nouveaux };
}

export function createProspectFollowUpFunction(getDeps: () => RuntimeDeps = createRuntimeDeps) {
  return inngest.createFunction(
    {
      id: PROSPECT_FOLLOW_UP_FUNCTION_ID,
      name: "Agent 5 — prospection par email (relances et nouveaux emails)",
      triggers: [{ cron: PROSPECT_FOLLOW_UP_CRON }],
      concurrency: { limit: 1 },
      retries: 2,
      onFailure: async ({ error }) => {
        captureError(error, { source: PROSPECT_FOLLOW_UP_FUNCTION_ID });
      },
    },
    async ({ step }) => {
      const d = getDeps();
      return handleProspectFollowUps({
        step: toStepTools(step),
        deps: {
          messaging: d.messaging,
          appUrl: d.appUrl,
          mailboxReady: isSmtpConfigured(),
          reportError: d.reportError,
          llm: d.llm,
          fetchPage: (url, init) => fetch(url, init),
          resolveMx: (domain) => resolveMx(domain),
          fetchDirectory: (url, init) => fetch(url, init),
          notify: { db: d.db, telegram: d.telegram, whatsapp: d.whatsapp, appUrl: d.appUrl, reportError: d.reportError },
        },
      });
    },
  );
}

/**
 * Réponses de prospection : toutes les 20 minutes de 5 h à 21 h UTC, lecture de la boîte IONOS
 * (IMAP, lecture seule) et rattachement des réponses aux prospects (relances arrêtées).
 * Sans IMAP_HOST : rien n'est lu.
 */
export const PROSPECT_REPLIES_FUNCTION_ID = "prospection-reponses";
export const PROSPECT_REPLIES_CRON = "*/20 5-21 * * *";

export async function handleProspectReplies(p: { step: StepTools; deps: ReplyDeps; configured: boolean }) {
  if (!p.configured) return { statut: "non_branche" };
  const result = await p.step.run("lecture", () => recordProspectReplies(p.deps));
  return { statut: "ok", ...result };
}

export function createProspectRepliesFunction(getDeps: () => RuntimeDeps = createRuntimeDeps) {
  return inngest.createFunction(
    {
      id: PROSPECT_REPLIES_FUNCTION_ID,
      name: "Agent 5 — réponses de prospection (boîte email)",
      triggers: [{ cron: PROSPECT_REPLIES_CRON }],
      concurrency: { limit: 1 },
      retries: 1,
      onFailure: async ({ error }) => {
        captureError(error, { source: PROSPECT_REPLIES_FUNCTION_ID });
      },
    },
    async ({ step }) => {
      const d = getDeps();
      const e = env();
      return handleProspectReplies({
        step: toStepTools(step),
        configured: isImapConfigured(e),
        deps: { db: d.db, reader: createImapMailboxReader(e), now: d.now, ownAddress: e.SMTP_USER ? senderAddress(e.SMTP_USER) : null },
      });
    },
  );
}
