import { and, desc, eq, lt, or, sql } from "drizzle-orm";
import { messages, users, type Message } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { normalizeEmail } from "@/lib/crm/normalize";
import { EN_FILE_LEASE_MS, type EmailProvider } from "@/lib/messaging";
import { sanitizeErrorMessage } from "@/lib/messaging/sanitize";
import { getSetting } from "@/lib/settings";
import { collectMorningRecap } from "./collect";
import { buildMorningRecapEmail, type RecapEmail } from "./format";
import { findDueRecapSlot, latestRecapSlot, type RecapPrefs, type RecapSlot } from "./schedule";

/**
 * Envoi du récapitulatif du matin aux propriétaires actifs (email interne, jamais à un client).
 *
 * - Réglage `notifications.emailRecapActif` à false → rien.
 * - Une fois par jour local et par propriétaire : clé `recap-matin-<jour>-<id>` unique dans
 *   `messages` (journal de l'envoi). Le contenu gardé en base est un RÉSUMÉ chiffré, sans
 *   prénom ni lien : l'email complet n'est conservé que chez le destinataire.
 * - Échec du fournisseur : `echec` ; le passage suivant (15 minutes plus tard) réessaie, au plus
 *   `RECAP_MAX_ATTEMPTS` fois et pendant la fenêtre de rattrapage. Un envoi resté `en_file`
 *   (processus interrompu) est repris après `EN_FILE_LEASE_MS`.
 * - Comme les alertes Telegram, il part AUSSI en mode simulation (message interne), avec
 *   « [SIMULATION] » dans l'objet. Hors production, le fournisseur Resend le redirige vers
 *   EMAIL_REDIRECT_TO.
 */

export type RecapDeps = {
  db: DbOrTx;
  email: EmailProvider;
  appUrl: string;
  now: () => Date;
  /** RESEND_API_KEY et EMAIL_FROM présents : sans eux, aucun essai (rien n'est journalisé). */
  emailConfigured: boolean;
  reportError?: (err: unknown, context: Record<string, unknown>) => void;
};

/** Valeur de `messages.sent_by` pour ce récapitulatif. */
export const RECAP_SENDER = "recap_matin";
export const RECAP_MAX_ATTEMPTS = 3;

export type RecapRunResult =
  | { status: "desactive" | "pas_l_heure" }
  | { status: "email_non_configure" | "aucun_destinataire"; date: string }
  | { status: "traite"; date: string; envoyes: number; dejaEnvoyes: number; echecs: number; ignores: number };

export function recapIdempotencyKey(date: string, userId: string): string {
  return `recap-matin-${date}-${userId}`;
}

async function recapPrefs(db: DbOrTx): Promise<RecapPrefs> {
  const horaires = await getSetting(db, "horaires");
  return { time: horaires.recapMatin, timeZone: horaires.fuseau };
}

async function buildEmail(db: DbOrTx, appUrl: string, now: Date, slot: RecapSlot, prefs: RecapPrefs, preview: boolean): Promise<RecapEmail> {
  const [data, societe] = await Promise.all([
    collectMorningRecap(db, { from: slot.periodStart, to: slot.scheduledAt, now }),
    getSetting(db, "societe"),
  ]);
  return buildMorningRecapEmail(data, { companyName: societe.nom, appUrl, slot, prefs, preview });
}

type Owner = { id: string; email: string };

async function activeOwners(db: DbOrTx): Promise<Owner[]> {
  const rows = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(and(eq(users.role, "proprietaire"), eq(users.active, true)))
    .orderBy(users.id);
  return rows.flatMap((row) => {
    const email = normalizeEmail(row.email);
    return email ? [{ id: row.id, email }] : [];
  });
}

type Outcome = "envoye" | "deja_envoye" | "echec" | "ignore";

/** Peut-on (re)prendre cet envoi ? Envoyé, en cours ou essais épuisés : non. */
function claimable(row: Pick<Message, "status" | "attempts" | "updatedAt">, now: Date): boolean {
  if (row.attempts >= RECAP_MAX_ATTEMPTS) return false;
  if (row.status === "echec") return true;
  return row.status === "en_file" && row.updatedAt.getTime() < now.getTime() - EN_FILE_LEASE_MS;
}

/**
 * Prend l'envoi pour soi (ligne `en_file`, essai compté) ; null si un autre passage l'a déjà,
 * s'il est parti ou si les essais sont épuisés.
 */
async function claim(deps: RecapDeps, owner: Owner, key: string, email: RecapEmail, now: Date): Promise<Message | null> {
  const values = { subject: email.subject, content: email.summary, recipient: owner.email, status: "en_file" as const, updatedAt: now };
  const [inserted] = await deps.db
    .insert(messages)
    .values({ ...values, direction: "sortant", channel: "email", idempotencyKey: key, sentBy: RECAP_SENDER, attempts: 1 })
    .onConflictDoNothing({ target: messages.idempotencyKey })
    .returning();
  if (inserted) return inserted;

  const cutoff = new Date(now.getTime() - EN_FILE_LEASE_MS);
  const [claimed] = await deps.db
    .update(messages)
    .set({ ...values, statusDetail: null, attempts: sql`${messages.attempts} + 1` })
    .where(
      and(
        eq(messages.idempotencyKey, key),
        lt(messages.attempts, RECAP_MAX_ATTEMPTS),
        or(eq(messages.status, "echec"), and(eq(messages.status, "en_file"), lt(messages.updatedAt, cutoff))),
      ),
    )
    .returning();
  return claimed ?? null;
}

async function deliver(deps: RecapDeps, owner: Owner, date: string, email: RecapEmail): Promise<Outcome> {
  const key = recapIdempotencyKey(date, owner.id);
  const now = deps.now();
  const row = await claim(deps, owner, key, email, now);
  if (!row) {
    const [existing] = await deps.db.select({ status: messages.status }).from(messages).where(eq(messages.idempotencyKey, key)).limit(1);
    return existing?.status === "envoye" ? "deja_envoye" : "ignore";
  }
  try {
    // Clé propre à chaque essai : chez Resend, une même clé avec un contenu différent est refusée.
    const { providerId } = await deps.email.send({
      to: owner.email,
      subject: email.subject,
      text: email.text,
      html: email.html,
      idempotencyKey: `${key}-${row.attempts}`,
    });
    await deps.db
      .update(messages)
      .set({ status: "envoye", providerId, sentAt: deps.now(), statusDetail: null, updatedAt: deps.now() })
      .where(eq(messages.id, row.id));
    return "envoye";
  } catch (err) {
    const detail = sanitizeErrorMessage(err);
    await deps.db.update(messages).set({ status: "echec", statusDetail: detail, updatedAt: deps.now() }).where(eq(messages.id, row.id));
    console.error("[recap] Échec de l'envoi du récapitulatif", { userId: owner.id, attempt: row.attempts, error: detail });
    try {
      deps.reportError?.(err, { source: "recap_matin", userId: owner.id, attempt: row.attempts });
    } catch {
      // Le signalement ne doit jamais faire échouer l'envoi aux autres propriétaires.
    }
    return "echec";
  }
}

/** Un passage de la fonction planifiée. Sortie : statuts et comptes seulement (gardée par Inngest). */
export async function runMorningRecap(deps: RecapDeps): Promise<RecapRunResult> {
  const now = deps.now();
  const notifications = await getSetting(deps.db, "notifications");
  if (!notifications.emailRecapActif) return { status: "desactive" };
  const prefs = await recapPrefs(deps.db);
  const slot = findDueRecapSlot(now, prefs);
  if (!slot) return { status: "pas_l_heure" };
  if (!deps.emailConfigured) return { status: "email_non_configure", date: slot.date };
  const owners = await activeOwners(deps.db);
  if (owners.length === 0) return { status: "aucun_destinataire", date: slot.date };

  // Déjà fait pour tout le monde (cas de tous les passages suivants de la matinée) : rien à lire.
  const done = await deps.db
    .select({ key: messages.idempotencyKey, status: messages.status, attempts: messages.attempts, updatedAt: messages.updatedAt })
    .from(messages)
    .where(and(eq(messages.sentBy, RECAP_SENDER), sql`${messages.idempotencyKey} like ${`recap-matin-${slot.date}-%`}`));
  const byKey = new Map(done.map((row) => [row.key, row]));
  const result = { status: "traite" as const, date: slot.date, envoyes: 0, dejaEnvoyes: 0, echecs: 0, ignores: 0 };
  const todo: Owner[] = [];
  for (const owner of owners) {
    const row = byKey.get(recapIdempotencyKey(slot.date, owner.id));
    if (!row || claimable(row, now)) todo.push(owner);
    else if (row.status === "envoye") result.dejaEnvoyes += 1;
    else result.ignores += 1;
  }
  if (todo.length === 0) return result;

  const email = await buildEmail(deps.db, deps.appUrl, now, slot, prefs, false);
  for (const owner of todo) {
    const outcome = await deliver(deps, owner, slot.date, email);
    if (outcome === "envoye") result.envoyes += 1;
    else if (outcome === "deja_envoye") result.dejaEnvoyes += 1;
    else if (outcome === "echec") result.echecs += 1;
    else result.ignores += 1;
  }
  return result;
}

/** Aperçu (tableau de bord) : le récapitulatif du dernier créneau passé, sans rien envoyer. */
export async function previewMorningRecap(db: DbOrTx, appUrl: string, now: Date): Promise<RecapEmail> {
  const prefs = await recapPrefs(db);
  return buildEmail(db, appUrl, now, latestRecapSlot(now, prefs), prefs, true);
}

export type LastRecapStatus = {
  date: string;
  sent: number;
  failed: number;
  /** Dernier envoi réussi (ou dernière tentative). */
  at: Date;
};

/** Dernier jour où un récapitulatif a été tenté : combien sont partis, combien ont échoué. */
export async function lastRecapStatus(db: DbOrTx): Promise<LastRecapStatus | null> {
  const [latest] = await db
    .select({ key: messages.idempotencyKey })
    .from(messages)
    .where(eq(messages.sentBy, RECAP_SENDER))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(1);
  const date = latest?.key?.slice("recap-matin-".length, "recap-matin-".length + 10);
  if (!date) return null;
  const rows = await db
    .select({ status: messages.status, sentAt: messages.sentAt, updatedAt: messages.updatedAt })
    .from(messages)
    .where(and(eq(messages.sentBy, RECAP_SENDER), sql`${messages.idempotencyKey} like ${`recap-matin-${date}-%`}`));
  const at = rows.reduce((max, row) => Math.max(max, (row.sentAt ?? row.updatedAt).getTime()), 0);
  return {
    date,
    sent: rows.filter((row) => row.status === "envoye").length,
    failed: rows.filter((row) => row.status === "echec").length,
    at: new Date(at),
  };
}
