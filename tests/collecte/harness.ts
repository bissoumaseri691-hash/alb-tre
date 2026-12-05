/**
 * Banc d'essai de l'agent 1 : base PGlite migrée et amorcée (réglages, zone de Melun, modèles),
 * faux clients (modèle IA, géocodeur, email, SMS, Telegram), horloge réglable et événements
 * émis enregistrés. Aucun accès réseau. Sans dépendance à Vitest : aussi utilisé par
 * scripts/eval-collecte.ts (qui y branche le vrai modèle).
 *
 * Variables d'environnement attendues (à poser par l'appelant) : APP_ENV, APP_URL,
 * TOKEN_SIGNING_SECRET, OPT_OUT_PEPPER (voir `COLLECTE_TEST_ENV`).
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { CollecteDeps, CollecteEmittedEvent } from "@/agents/collecte";
import { leads, messages, templates, users, type Message } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import type { Db } from "@/db/types";
import { estimateFakeTokens, type LlmClient, type LlmRequest } from "@/lib/ai";
import { ingestIncomingLead, type IncomingLead } from "@/lib/crm";
import { createFakeGeocoder, seedDefaultServiceArea, type Geocoder, type GeocodeQuery } from "@/lib/geo";
import {
  createFakeEmailProvider,
  createFakeSmsProvider,
  seedDefaultTemplates,
  type FakeEmailProvider,
  type FakeSmsProvider,
} from "@/lib/messaging";
import { createFakeTelegramClient, type FakeTelegramClient } from "@/lib/notify";
import { getSetting, seedDefaultSettings, setSetting } from "@/lib/settings";
import { geocodeFixture } from "./cases";

export const COMPANY_NAME = "Nettoyage Test";
export const APP_URL = "https://app.exemple.fr";
export const OWNER_CHAT_ID = "900000001";

export const COLLECTE_TEST_ENV: Record<string, string> = {
  APP_ENV: "test",
  APP_URL,
  TOKEN_SIGNING_SECRET: "secret-de-test-collecte-0123456789-abcdefghij",
  OPT_OUT_PEPPER: "poivre-de-test-collecte-0123456789",
};

/** Lundi 9 novembre 2026, 11 h à Paris : deux minutes après la réception des cas. */
export const HARNESS_NOW = new Date("2026-11-09T10:00:00Z");

// ---------------------------------------------------------------------------
// Faux modèle piloté par file d'attente
// ---------------------------------------------------------------------------

export type ScriptedReply = string | ((req: LlmRequest) => string);

export type ScriptedLlm = LlmClient & {
  calls: LlmRequest[];
  /** Ajoute des réponses à la file (consommées dans l'ordre). */
  reply: (...replies: ScriptedReply[]) => void;
  pending: () => number;
};

export function createScriptedLlm(): ScriptedLlm {
  const queue: ScriptedReply[] = [];
  const calls: LlmRequest[] = [];
  return {
    calls,
    reply: (...replies) => {
      queue.push(...replies);
    },
    pending: () => queue.length,
    async complete(req) {
      calls.push(structuredClone(req));
      const next = queue.shift();
      if (next === undefined) throw new Error(`Faux modèle : aucune réponse prévue pour l'appel n° ${calls.length}`);
      const text = typeof next === "function" ? next(req) : next;
      return {
        text,
        model: req.model,
        inputTokens: estimateFakeTokens(req.system) + estimateFakeTokens(req.userContent),
        outputTokens: estimateFakeTokens(text),
        stopReason: "end_turn",
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Banc d'essai
// ---------------------------------------------------------------------------

export type Clock = { now: () => Date; set: (d: Date) => void; advance: (ms: number) => void };

export function createClock(start: Date): Clock {
  let current = new Date(start);
  return {
    now: () => new Date(current),
    set: (d) => {
      current = new Date(d);
    },
    advance: (ms) => {
      current = new Date(current.getTime() + ms);
    },
  };
}

export type CollecteHarness = {
  t: TestDb;
  db: Db;
  deps: CollecteDeps;
  llm: ScriptedLlm;
  geocoder: Geocoder & { calls: GeocodeQuery[] };
  email: FakeEmailProvider;
  sms: FakeSmsProvider;
  telegram: FakeTelegramClient;
  emitted: CollecteEmittedEvent[];
  clock: Clock;
  close: () => Promise<void>;
};

export type HarnessOptions = {
  /** Modèles de messages pré-approuvés (sinon : file « À valider »). Défaut : true. */
  approveTemplates?: boolean;
  /** Mode simulation global. Défaut : false. */
  simulation?: boolean;
  now?: Date;
  /** Client IA (par défaut : faux modèle piloté). */
  llm?: LlmClient;
  geocoder?: Geocoder & { calls: GeocodeQuery[] };
};

export async function createCollecteHarness(opts: HarnessOptions = {}): Promise<CollecteHarness> {
  const t = await createTestDb();
  const db = t.db;
  await db.transaction(async (tx) => {
    await seedDefaultSettings(tx);
    await seedDefaultServiceArea(tx);
    await seedDefaultTemplates(tx);
  });

  const societe = await getSetting(db, "societe");
  await setSetting(db, "societe", { ...societe, nom: COMPANY_NAME, telephone: "01 60 00 00 00" }, null);
  const agents = await getSetting(db, "agents");
  await setSetting(db, "agents", { ...agents, simulationGlobale: opts.simulation ?? false }, null);

  const ownerId = randomUUID();
  await db.insert(users).values({
    id: ownerId,
    email: "proprietaire@exemple.fr",
    fullName: "Propriétaire",
    role: "proprietaire",
    telegramChatId: OWNER_CHAT_ID,
  });
  if (opts.approveTemplates ?? true) {
    await db.update(templates).set({ approvedAt: new Date("2026-10-01T00:00:00Z"), approvedBy: ownerId });
  }

  const clock = createClock(opts.now ?? HARNESS_NOW);
  const llm = createScriptedLlm();
  const geocoder = opts.geocoder ?? createFakeGeocoder(geocodeFixture);
  const email = createFakeEmailProvider();
  const sms = createFakeSmsProvider();
  const telegram = createFakeTelegramClient();
  const emitted: CollecteEmittedEvent[] = [];

  const deps: CollecteDeps = {
    db,
    llm: opts.llm ?? llm,
    geocoder,
    messaging: { db, email, sms, now: clock.now },
    telegram,
    appUrl: APP_URL,
    now: clock.now,
    emit: async (event) => {
      emitted.push(event);
    },
  };

  return { t, db, deps, llm, geocoder, email, sms, telegram, emitted, clock, close: () => t.close() };
}

/** Enregistre une demande (comme le webhook Meta ou le formulaire du site) et renvoie son id. */
export async function ingest(h: Pick<CollecteHarness, "db">, incoming: IncomingLead): Promise<string> {
  const result = await ingestIncomingLead(h.db, incoming);
  return result.lead.id;
}

export async function loadLeadRow(db: Db, leadId: string) {
  const [row] = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!row) throw new Error(`Demande introuvable : ${leadId}`);
  return row;
}

export async function leadMessages(db: Db, leadId: string): Promise<Message[]> {
  return db.select().from(messages).where(eq(messages.leadId, leadId));
}

/** Textes réellement remis aux fournisseurs (email : objet + corps ; SMS : corps). */
export function deliveredTexts(h: Pick<CollecteHarness, "email" | "sms">): string[] {
  return [...h.email.sent.map((m) => `${m.subject}\n${m.text}`), ...h.sms.sent.map((m) => m.text)];
}
