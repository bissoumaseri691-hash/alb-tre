import { notifyOwners, type TelegramClient, type WhatsAppClient } from "@/lib/notify";
import { captureError } from "@/lib/observability";
import { EMPTY_PURGE_COUNTS, purgeBatch, purgeOldLogs, type LogPurgeResult, type PurgeCounts, type PurgeDeps } from "@/lib/rgpd/purge";
import { isPhotoStorageConfigured, removeLeadPhotos } from "@/lib/storage";
import { inngest } from "./client";
import { createRuntimeDeps } from "./deps";
import { toStepTools, type StepTools } from "./steps";

/**
 * Purge RGPD mensuelle (le 1er du mois, 3 h UTC) : `lib/rgpd/purge`. Chaque lot est une étape
 * (25 contacts) ; un contact en échec (stockage des photos) est écarté du reste du passage et
 * repris le mois suivant. Les propriétaires reçoivent un compte sur Telegram, jamais de nom.
 */

export const RGPD_PURGE_FUNCTION_ID = "rgpd-purge";
export const RGPD_PURGE_CRON = "0 3 1 * *";
/** 40 lots de 25 : 1 000 contacts au plus par passage, le reste le mois suivant. */
export const RGPD_PURGE_MAX_BATCHES = 40;

export type RgpdPurgeDeps = PurgeDeps & { telegram: TelegramClient; whatsapp?: WhatsAppClient; appUrl: string };

export type RgpdPurgeResult = PurgeCounts & { journaux: LogPurgeResult };

export async function handleRgpdPurge(p: { step: StepTools; deps: RgpdPurgeDeps }): Promise<RgpdPurgeResult> {
  const totals: PurgeCounts = { ...EMPTY_PURGE_COUNTS };
  const exclude: string[] = [];
  for (let i = 0; i < RGPD_PURGE_MAX_BATCHES; i++) {
    const batch = await p.step.run(`lot-${i}`, () => purgeBatch(p.deps, { exclude }));
    totals.supprimes += batch.counts.supprimes;
    totals.anonymises += batch.counts.anonymises;
    totals.indesirables += batch.counts.indesirables;
    totals.echecs += batch.counts.echecs;
    exclude.push(...batch.failed);
    if (!batch.more) break;
  }
  const journaux = await p.step.run("journaux", () => purgeOldLogs(p.deps.db, p.deps.now()));
  const contacts = totals.supprimes + totals.anonymises + totals.indesirables;
  if (contacts > 0) {
    await p.step.run("notifier", () =>
      notifyOwners(
        { db: p.deps.db, telegram: p.deps.telegram, whatsapp: p.deps.whatsapp, appUrl: p.deps.appUrl, reportError: p.deps.report },
        { kind: "purge_rgpd", count: contacts, path: "/contacts" },
      ),
    );
  }
  return { ...totals, journaux };
}

export function createRgpdPurgeFunction(
  getDeps: () => RgpdPurgeDeps = () => {
    const d = createRuntimeDeps();
    return {
      db: d.db,
      now: d.now,
      telegram: d.telegram,
      whatsapp: d.whatsapp,
      appUrl: d.appUrl,
      storage: { configured: isPhotoStorageConfigured(), remove: removeLeadPhotos },
      report: captureError,
    };
  },
) {
  return inngest.createFunction(
    {
      id: RGPD_PURGE_FUNCTION_ID,
      name: "Purge RGPD mensuelle",
      triggers: [{ cron: RGPD_PURGE_CRON }],
      concurrency: { limit: 1 },
      retries: 3,
      onFailure: async ({ error }) => {
        captureError(error, { source: RGPD_PURGE_FUNCTION_ID });
      },
    },
    async ({ step }) => handleRgpdPurge({ step: toStepTools(step), deps: getDeps() }),
  );
}
