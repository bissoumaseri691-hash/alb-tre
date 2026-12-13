/**
 * Câblage Inngest (étape 3) : chaque gestionnaire est exécuté avec un faux `step` (les étapes
 * s'exécutent, attentes et envois sont enregistrés, l'horloge avance pendant une attente),
 * sur PGlite et de faux fournisseurs. Aucun serveur Inngest, aucun réseau.
 */
import { eq } from "drizzle-orm";
import { NonRetriableError } from "inngest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { processLead } from "@/agents/collecte";
import {
  COLLECTE_FUNCTION_IDS,
  SURVEILLANCE_CRON,
  complementReprocessEventId,
  handleCollecteFailure,
  handleComplementReceived,
  handleComplementRequested,
  handleLeadReceived,
  handleMetaLeadgen,
  handleSurveillance,
  reprocessEventId,
} from "@/agents/collecte/functions";
import { agentRuns, approvals, leadEvents, leads, messages, users } from "@/db/schema";
import type { Db } from "@/db/types";
import {
  approvalDecided,
  complementReceived,
  complementRequested,
  inngest,
  leadQualified,
  leadReceived,
  metaLeadgenReceived,
} from "@/inngest/client";
import { createLazyLlmClient, emitCollecteEvent, toInngestEvent } from "@/inngest/deps";
import { functions } from "@/inngest/functions";
import { DEVIS_FUNCTION_IDS, QUOTE_SURVEILLANCE_CRON } from "@/agents/devis/functions";
import { RELANCES_CRON, RELANCES_FUNCTION_ID, REVIEWS_CRON, REVIEWS_FUNCTION_ID } from "@/agents/relances/functions";
import {
  COPROS_CRON,
  COPROS_FUNCTION_ID,
  PROSPECT_FOLLOW_UP_CRON,
  PROSPECT_FOLLOW_UP_FUNCTION_ID,
  PROSPECT_REPLIES_CRON,
  PROSPECT_REPLIES_FUNCTION_ID,
  VEILLE_CRON,
  VEILLE_FUNCTION_ID,
} from "@/agents/veille/functions";
import { CALLBACK_FUNCTION_ID } from "@/inngest/callback";
import { RECAP_CRON, RECAP_FUNCTION_ID } from "@/inngest/recap";
import { PRICE_GAPS_CRON, PRICE_GAPS_FUNCTION_ID } from "@/inngest/price-gaps";
import { PUB_MONITOR_CRON, PUB_MONITOR_FUNCTION_ID, PUB_PROPOSALS_CRON, PUB_PROPOSALS_FUNCTION_ID } from "@/agents/pub/functions";
import { RGPD_PURGE_CRON, RGPD_PURGE_FUNCTION_ID } from "@/inngest/rgpd";
import { MAX_DEFERRALS, failFastOn, followDeferrals, type OutgoingEvent, type StepTools } from "@/inngest/steps";
import { VALIDATION_FUNCTION_ID, handleApprovalDecided, handleApprovalFailure } from "@/inngest/validation";
import { createFakeLlmClient, type LlmRequest } from "@/lib/ai";
import { decideApproval } from "@/lib/approvals";
import { updateLeadDetails, type IncomingLead } from "@/lib/crm";
import { __resetEnvForTests } from "@/lib/env";
import { createFakeMetaGraphClient, type MetaLead } from "@/lib/meta";
import { getSetting, setSetting } from "@/lib/settings";
import { COLLECTE_CASES, type CollecteCase } from "../collecte/cases";
import {
  COLLECTE_TEST_ENV,
  createCollecteHarness,
  ingest,
  leadMessages,
  loadLeadRow,
  type Clock,
  type CollecteHarness,
  type HarnessOptions,
} from "../collecte/harness";

// ---------------------------------------------------------------------------
// Faux `step` et banc d'essai
// ---------------------------------------------------------------------------

type FakeStep = StepTools & {
  ran: string[];
  sleeps: Array<{ id: string; until: string }>;
  sent: Array<{ id: string; events: OutgoingEvent[] }>;
};

/** Exécute les étapes (sortie passée par JSON, comme Inngest) ; une attente avance l'horloge. */
function createFakeStep(clock?: Clock): FakeStep {
  const ran: string[] = [];
  const sleeps: FakeStep["sleeps"] = [];
  const sent: FakeStep["sent"] = [];
  return {
    ran,
    sleeps,
    sent,
    async run<T>(id: string, fn: () => Promise<T>): Promise<T> {
      ran.push(id);
      const out = await fn();
      return out === undefined ? out : (JSON.parse(JSON.stringify(out)) as T);
    },
    async sleepUntil(id, until) {
      sleeps.push({ id, until });
      if (clock && Date.parse(until) > clock.now().getTime()) clock.set(new Date(until));
    },
    async sendEvent(id, events) {
      sent.push({ id, events: Array.isArray(events) ? events : [events] });
      return { ids: [] };
    },
  };
}

let h: CollecteHarness;
let open = false;

async function setup(opts: HarnessOptions = {}): Promise<void> {
  h = await createCollecteHarness(opts);
  open = true;
}

beforeEach(() => {
  for (const [key, value] of Object.entries(COLLECTE_TEST_ENV)) vi.stubEnv(key, value);
  __resetEnvForTests();
});

afterEach(async () => {
  if (open) await h.close();
  open = false;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  __resetEnvForTests();
});

function getCase(id: string): CollecteCase {
  const c = COLLECTE_CASES.find((x) => x.id === id);
  if (!c) throw new Error(`Cas inconnu : ${id}`);
  return c;
}

/** Contact joignable par mobile seulement (pas de repli sur l'email quand les SMS sont fermés). */
function mobileOnly(id: string): Partial<IncomingLead> {
  const c = getCase(id);
  const answers = { ...c.incoming.answers };
  delete answers.email;
  return { contact: { ...c.incoming.contact, email: null }, answers };
}

/** Enregistre le cas et prépare la réponse du faux modèle. */
async function ingestCase(id: string, patch: Partial<IncomingLead> = {}): Promise<string> {
  const c = getCase(id);
  h.llm.reply(JSON.stringify(c.extraction));
  return ingest(h, { ...c.incoming, ...patch });
}

async function eventsOf(db: Db, leadId: string, type: string) {
  const rows = await db.select().from(leadEvents).where(eq(leadEvents.leadId, leadId));
  return rows.filter((e) => e.type === type);
}

/** Réponse du client au mini-formulaire, sans émission de l'événement (cas d'une émission ratée). */
async function completeWith(leadId: string, patch: Parameters<typeof updateLeadDetails>[2]) {
  await updateLeadDetails(h.db, leadId, patch, { actorType: "systeme" });
  await h.db.update(leads).set({ complementReceivedAt: h.clock.now() }).where(eq(leads.id, leadId));
}

async function stopAgent(): Promise<void> {
  const agents = await getSetting(h.db, "agents");
  await setSetting(
    h.db,
    "agents",
    { ...agents, agents: { ...agents.agents, collecte: { ...agents.agents.collecte, actif: false } } },
    null,
  );
}

const HOUR = 3_600_000;
const MINUTE = 60_000;

// ---------------------------------------------------------------------------

describe("configuration des fonctions", () => {
  type FnOpts = {
    id: string;
    triggers?: unknown[];
    concurrency?: unknown;
    cancelOn?: unknown[];
    retries?: number;
    onFailure?: unknown;
  };
  const byId = new Map(functions.map((fn) => [(fn.opts as FnOpts).id, fn.opts as FnOpts]));

  it("expose les vingt fonctions, chacune avec son déclencheur, ses essais et son onFailure", () => {
    expect([...byId.keys()].sort()).toEqual(
      [
        ...Object.values(COLLECTE_FUNCTION_IDS),
        ...Object.values(DEVIS_FUNCTION_IDS),
        RELANCES_FUNCTION_ID,
        REVIEWS_FUNCTION_ID,
        VEILLE_FUNCTION_ID,
        COPROS_FUNCTION_ID,
        PROSPECT_FOLLOW_UP_FUNCTION_ID,
        PROSPECT_REPLIES_FUNCTION_ID,
        VALIDATION_FUNCTION_ID,
        RECAP_FUNCTION_ID,
        CALLBACK_FUNCTION_ID,
        RGPD_PURGE_FUNCTION_ID,
        PRICE_GAPS_FUNCTION_ID,
        PUB_MONITOR_FUNCTION_ID,
        PUB_PROPOSALS_FUNCTION_ID,
      ].sort(),
    );
    // Purge RGPD : le 1er du mois.
    expect(byId.get(RGPD_PURGE_FUNCTION_ID)?.triggers).toEqual([{ cron: RGPD_PURGE_CRON }]);
    expect(byId.get(PRICE_GAPS_FUNCTION_ID)?.triggers).toEqual([{ cron: PRICE_GAPS_CRON }]);
    expect(byId.get(PUB_MONITOR_FUNCTION_ID)?.triggers).toEqual([{ cron: PUB_MONITOR_CRON }]);
    expect(byId.get(PUB_PROPOSALS_FUNCTION_ID)?.triggers).toEqual([{ cron: PUB_PROPOSALS_CRON }]);
    // Agent 3 : vérification horaire des devis envoyés.
    expect(byId.get(RELANCES_FUNCTION_ID)?.triggers).toEqual([{ cron: RELANCES_CRON }]);
    expect(byId.get(REVIEWS_FUNCTION_ID)?.triggers).toEqual([{ cron: REVIEWS_CRON }]);
    expect(byId.get(VEILLE_FUNCTION_ID)?.triggers).toEqual([{ cron: VEILLE_CRON }]);
    // Relances de la prospection : du lundi au vendredi.
    expect(byId.get(PROSPECT_FOLLOW_UP_FUNCTION_ID)?.triggers).toEqual([{ cron: PROSPECT_FOLLOW_UP_CRON }]);
    expect(PROSPECT_FOLLOW_UP_CRON).toBe("0 7 * * 1-5");
    expect(byId.get(PROSPECT_REPLIES_FUNCTION_ID)?.triggers).toEqual([{ cron: PROSPECT_REPLIES_CRON }]);
    expect(PROSPECT_REPLIES_CRON).toBe("*/20 5-21 * * *");
    expect(byId.get(COPROS_FUNCTION_ID)?.triggers).toEqual([{ cron: COPROS_CRON }]);
    // Agent 2 : sur chaque demande qualifiée, une exécution à la fois par demande ; filet toutes les 10 min.
    expect(byId.get(DEVIS_FUNCTION_IDS.preparer)?.triggers).toEqual([leadQualified]);
    expect(byId.get(DEVIS_FUNCTION_IDS.preparer)?.concurrency).toEqual({ limit: 1, key: "event.data.leadId" });
    expect(byId.get(DEVIS_FUNCTION_IDS.surveillance)?.triggers).toEqual([{ cron: QUOTE_SURVEILLANCE_CRON }]);
    expect(byId.get(COLLECTE_FUNCTION_IDS.metaLeadgen)?.triggers).toEqual([metaLeadgenReceived]);
    expect(byId.get(COLLECTE_FUNCTION_IDS.traiterLead)?.triggers).toEqual([leadReceived]);
    expect(byId.get(COLLECTE_FUNCTION_IDS.relanceComplement)?.triggers).toEqual([complementRequested]);
    expect(byId.get(COLLECTE_FUNCTION_IDS.complementRecu)?.triggers).toEqual([complementReceived]);
    expect(byId.get(COLLECTE_FUNCTION_IDS.surveillance)?.triggers).toEqual([{ cron: SURVEILLANCE_CRON }]);
    expect(byId.get(VALIDATION_FUNCTION_ID)?.triggers).toEqual([approvalDecided]);
    expect(byId.get(RECAP_FUNCTION_ID)?.triggers).toEqual([{ cron: RECAP_CRON }]);
    // Alerte de rappel : sur chaque demande reçue, une exécution à la fois par demande.
    expect(byId.get(CALLBACK_FUNCTION_ID)?.triggers).toEqual([leadReceived]);
    expect(byId.get(CALLBACK_FUNCTION_ID)?.concurrency).toEqual({ limit: 1, key: "event.data.leadId" });
    for (const opts of byId.values()) {
      expect(typeof opts.onFailure).toBe("function");
      expect(opts.retries).toBeGreaterThan(0);
    }
  });

  it("une seule exécution à la fois par demande ; la relance est annulée par le complément", () => {
    const perLead = { limit: 1, key: "event.data.leadId" };
    expect(byId.get(COLLECTE_FUNCTION_IDS.traiterLead)?.concurrency).toEqual(perLead);
    expect(byId.get(COLLECTE_FUNCTION_IDS.relanceComplement)?.concurrency).toEqual(perLead);
    expect(byId.get(COLLECTE_FUNCTION_IDS.complementRecu)?.concurrency).toEqual(perLead);
    expect(byId.get(COLLECTE_FUNCTION_IDS.surveillance)?.concurrency).toEqual({ limit: 1 });
    expect(byId.get(VALIDATION_FUNCTION_ID)?.concurrency).toEqual({ limit: 1, key: "event.data.approvalId" });
    expect(byId.get(RECAP_FUNCTION_ID)?.concurrency).toEqual({ limit: 1 });
    expect(byId.get(COLLECTE_FUNCTION_IDS.relanceComplement)?.cancelOn).toEqual([
      { event: complementReceived, if: "async.data.leadId == event.data.leadId" },
    ]);
  });

  it("l'import de la liste ne lit aucune variable d'environnement (module déjà chargé sans clé)", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    __resetEnvForTests();
    const mod = await import("@/inngest/functions");
    expect(mod.functions).toHaveLength(20);
  });
});

describe("dépendances réelles", () => {
  it("chaque événement de l'agent devient l'événement Inngest typé, avec le même identifiant", () => {
    const leadId = "7b0f0c5e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
    expect(toInngestEvent({ type: "lead_recu", leadId, id: `lead-recu-${leadId}` })).toMatchObject({
      name: leadReceived.name,
      data: { leadId },
      id: `lead-recu-${leadId}`,
    });
    expect(toInngestEvent({ type: "complement_demande", leadId, id: "x" })).toMatchObject({
      name: complementRequested.name,
    });
    expect(toInngestEvent({ type: "lead_qualifie", leadId, id: "y" })).toMatchObject({ name: leadQualified.name });
  });

  it("emitCollecteEvent envoie par inngest.send (dédoublonné par l'identifiant)", async () => {
    const send = vi.spyOn(inngest, "send").mockResolvedValue({ ids: ["evt"] } as never);
    const leadId = "7b0f0c5e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
    await emitCollecteEvent({ type: "lead_qualifie", leadId, id: `lead-qualifie-${leadId}` });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ name: leadQualified.name, id: `lead-qualifie-${leadId}` });
  });

  it("client IA paresseux : sans clé, erreur définitive claire ; avec clé, créé une seule fois", async () => {
    const request: LlmRequest = { model: "m", system: "s", userContent: "u", maxTokens: 10, jsonSchema: {} };
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    __resetEnvForTests();
    const factory = vi.fn(() => createFakeLlmClient(["{}", "{}"]));
    const missing = createLazyLlmClient(factory);
    await expect(missing.complete(request)).rejects.toBeInstanceOf(NonRetriableError);
    await expect(missing.complete(request)).rejects.toThrow(/ANTHROPIC_API_KEY/);
    expect(factory).not.toHaveBeenCalled();

    vi.stubEnv("ANTHROPIC_API_KEY", "cle-de-test");
    __resetEnvForTests();
    const lazy = createLazyLlmClient(factory);
    await lazy.complete(request);
    await lazy.complete(request);
    expect(factory).toHaveBeenCalledTimes(1);
  });
});

describe("outils d'étape", () => {
  it("failFastOn : erreur définitive → NonRetriableError au message masqué ; sinon relancée telle quelle", async () => {
    const definitive = failFastOn(
      () => true,
      async () => {
        throw new Error("contact jean.dupont@exemple.fr au 06 12 34 56 78");
      },
    );
    await expect(definitive).rejects.toBeInstanceOf(NonRetriableError);
    await expect(definitive).rejects.not.toThrow(/jean\.dupont|06 12 34 56 78/);

    const transient = new Error("base momentanément indisponible");
    await expect(
      failFastOn(
        () => false,
        async () => {
          throw transient;
        },
      ),
    ).rejects.toBe(transient);
  });

  it("followDeferrals : boucle bornée", async () => {
    const step = createFakeStep();
    const always = { deferredUntil: "2026-11-10T07:30:00.000Z" };
    const result = await followDeferrals(step, "x", always, async () => always);
    expect(result.attentes).toBe(MAX_DEFERRALS);
    expect(step.sleeps).toHaveLength(MAX_DEFERRALS);
  });
});

describe("collecte-meta-leadgen", () => {
  const metaLead: MetaLead = {
    id: "100000000000888",
    created_time: "2026-11-09T09:58:00+0000",
    form_id: "222",
    field_data: [
      { name: "full_name", values: ["Léa Bernard"] },
      { name: "email", values: ["lea.bernard@exemple.fr"] },
      { name: "phone_number", values: ["+33611223313"] },
      { name: "post_code", values: ["77000"] },
      { name: "city", values: ["Melun"] },
      { name: "service", values: ["fin_de_bail"] },
      { name: "surface", values: ["45 m2"] },
    ],
    custom_disclaimer_responses: [{ checkbox_key: "consentement", is_checked: "1" }],
  };
  const change = { leadgenId: metaLead.id, pageId: "111", formId: "222" };

  it("enregistre le lead puis émet « lead reçu » une seule fois ; le rejeu n'émet rien", async () => {
    await setup();
    const graph = createFakeMetaGraphClient({ [metaLead.id]: metaLead });
    const deps = { db: h.db, graph, now: h.clock.now };

    const step = createFakeStep();
    const first = await handleMetaLeadgen({ change, step, deps });
    expect(first.created).toBe(true);
    expect(step.ran).toEqual(["enregistrer-lead-meta"]);
    expect(step.sent).toHaveLength(1);
    expect(step.sent[0].id).toBe("emettre-lead-recu");
    expect(step.sent[0].events).toEqual([
      expect.objectContaining({ name: leadReceived.name, data: { leadId: first.leadId }, id: `lead-recu-${first.leadId}` }),
    ]);

    const replay = createFakeStep();
    expect(await handleMetaLeadgen({ change, step: replay, deps })).toEqual({ leadId: first.leadId, created: false });
    expect(replay.sent).toHaveLength(0);
    expect(graph.calls).toEqual([metaLead.id]);
  });

  it("accès refusé par Meta : erreur définitive, rien n'est enregistré", async () => {
    await setup();
    const graph = createFakeMetaGraphClient({});
    const step = createFakeStep();
    await expect(
      handleMetaLeadgen({ change: { leadgenId: "100000000000999" }, step, deps: { db: h.db, graph, now: h.clock.now } }),
    ).rejects.toBeInstanceOf(NonRetriableError);
    expect(step.sent).toHaveLength(0);
    expect(await h.db.select().from(leads)).toHaveLength(0);
  });
});

describe("collecte-traiter-lead", () => {
  it("traite la demande étape par étape : qualifiée, « lead qualifié » émis une fois", async () => {
    await setup();
    const leadId = await ingestCase("C13");
    const step = createFakeStep(h.clock);

    expect(await handleLeadReceived({ leadId, step, deps: h.deps })).toEqual({ outcome: "qualifie", attentes: 0 });
    expect(step.ran).toEqual(["controle", "geocodage", "extraction", "decision"]);
    expect((await loadLeadRow(h.db, leadId)).status).toBe("qualifie");
    expect(h.emitted.map((e) => e.type)).toEqual(["lead_qualifie"]);

    // Rejeu complet (nouvel événement de reprise) : ni appel IA, ni message, ni événement de plus.
    expect(await handleLeadReceived({ leadId, step: createFakeStep(h.clock), deps: h.deps })).toEqual({
      outcome: "qualifie",
      attentes: 0,
    });
    expect(h.llm.calls).toHaveLength(1);
    expect(await leadMessages(h.db, leadId)).toHaveLength(1);
    expect(h.emitted).toHaveLength(1);
  });

  it("demande incomplète : « à compléter », « complément demandé » émis", async () => {
    await setup();
    const leadId = await ingestCase("C09");
    const result = await handleLeadReceived({ leadId, step: createFakeStep(h.clock), deps: h.deps });
    expect(result).toEqual({ outcome: "a_completer", attentes: 0 });
    expect(h.emitted).toEqual([{ type: "complement_demande", leadId, id: `complement-demande-${leadId}` }]);
  });

  it("réponse reportée au matin : attente jusqu'à l'ouverture des SMS, puis envoi unique", async () => {
    await setup({ now: new Date("2026-11-09T22:20:00Z") });
    const leadId = await ingestCase("C13", {
      ...mobileOnly("C13"),
      receivedAt: new Date("2026-11-09T21:50:00Z"),
      sourceRef: "nuit-inngest",
    });
    const step = createFakeStep(h.clock);

    expect(await handleLeadReceived({ leadId, step, deps: h.deps })).toEqual({ outcome: "qualifie", attentes: 1 });
    expect(step.sleeps).toEqual([{ id: "decision-attente-1", until: "2026-11-10T07:30:00.000Z" }]);
    expect(step.ran).toEqual(["controle", "geocodage", "extraction", "decision", "decision-reprise-1"]);
    expect(h.sms.sent).toHaveLength(1);
    expect(h.emitted.map((e) => e.type)).toEqual(["lead_qualifie"]);
  });

  it("agent arrêté : seule l'étape de contrôle tourne", async () => {
    await setup();
    await stopAgent();
    const leadId = await ingestCase("C13");
    const step = createFakeStep(h.clock);
    expect(await handleLeadReceived({ leadId, step, deps: h.deps })).toEqual({
      outcome: "inchange",
      reason: "agent_arrete",
    });
    expect(step.ran).toEqual(["controle"]);
    expect(h.llm.calls).toHaveLength(0);
  });

  it("demande introuvable : erreur définitive (pas de nouvel essai)", async () => {
    await setup();
    await expect(
      handleLeadReceived({
        leadId: "7b0f0c5e-1c2d-4e5f-8a9b-0c1d2e3f4a5b",
        step: createFakeStep(h.clock),
        deps: h.deps,
      }),
    ).rejects.toBeInstanceOf(NonRetriableError);
  });
});

describe("collecte-relance-complement", () => {
  it("attend le délai réglé, relance une seule fois ; un rejeu ne relance pas", async () => {
    await setup();
    const leadId = await ingestCase("C09");
    await processLead(h.deps, leadId);
    const [complement] = await leadMessages(h.db, leadId);

    const step = createFakeStep(h.clock);
    expect(await handleComplementRequested({ leadId, step, deps: h.deps })).toEqual({ sent: true, attentes: 1 });
    expect(step.sleeps).toEqual([
      { id: "relance-attente-1", until: new Date(complement.sentAt!.getTime() + 24 * HOUR).toISOString() },
    ]);
    expect((await leadMessages(h.db, leadId)).map((m) => m.templateKey).sort()).toEqual([
      "complement_infos",
      "relance_complement",
    ]);

    expect(await handleComplementRequested({ leadId, step: createFakeStep(h.clock), deps: h.deps })).toEqual({
      sent: false,
      reason: "deja_relance",
      attentes: 0,
    });
    expect(await leadMessages(h.db, leadId)).toHaveLength(2);
  });

  it("complément reçu pendant l'attente : pas de relance", async () => {
    await setup();
    const leadId = await ingestCase("C09");
    await processLead(h.deps, leadId);
    const step = createFakeStep(h.clock);
    // L'attente se termine après la réponse du client (cancelOn n'a pas joué : le cœur revérifie).
    const sleepUntil = step.sleepUntil;
    step.sleepUntil = async (id, until) => {
      await completeWith(leadId, { surfaceM2: 52 });
      await sleepUntil(id, until);
    };
    expect(await handleComplementRequested({ leadId, step, deps: h.deps })).toEqual({
      sent: false,
      reason: "complement_recu",
      attentes: 1,
    });
    expect(await leadMessages(h.db, leadId)).toHaveLength(1);
  });
});

describe("collecte-complement-recu", () => {
  it("fiche complète : qualifiée sans nouvel appel IA", async () => {
    await setup();
    const leadId = await ingestCase("C09");
    await processLead(h.deps, leadId);
    await completeWith(leadId, { surfaceM2: 52 });

    const result = await handleComplementReceived({ leadId, step: createFakeStep(h.clock), deps: h.deps });
    expect(result).toEqual({ outcome: "qualifie", attentes: 0 });
    expect(h.llm.calls).toHaveLength(1);
    expect(h.emitted.map((e) => e.type)).toEqual(["complement_demande", "lead_qualifie"]);
  });

  it("complément reçu la nuit : l'accusé attend le matin, puis part une seule fois", async () => {
    await setup();
    const leadId = await ingestCase("C09", mobileOnly("C09"));
    await processLead(h.deps, leadId);
    expect(h.sms.sent).toHaveLength(1);

    h.clock.set(new Date("2026-11-09T22:20:00Z"));
    await completeWith(leadId, { surfaceM2: 52 });
    const step = createFakeStep(h.clock);
    expect(await handleComplementReceived({ leadId, step, deps: h.deps })).toEqual({
      outcome: "qualifie",
      attentes: 1,
    });
    expect(step.ran).toEqual(["reevaluation", "reevaluation-reprise-1"]);
    expect(step.sleeps).toEqual([{ id: "reevaluation-attente-1", until: "2026-11-10T07:30:00.000Z" }]);
    expect(h.sms.sent).toHaveLength(2);
    expect((await leadMessages(h.db, leadId)).map((m) => m.templateKey).sort()).toEqual([
      "accuse_reception",
      "complement_infos",
    ]);
  });
});

describe("collecte-surveillance", () => {
  it("renvoie une fois une demande restée « nouveau », puis alerte après 30 minutes", async () => {
    await setup();
    const leadId = await ingestCase("C13"); // reçue 2 minutes avant « maintenant »

    h.clock.advance(15 * MINUTE);
    const first = createFakeStep(h.clock);
    expect(await handleSurveillance({ step: first, deps: h.deps })).toEqual({
      renvoyees: 1,
      complements: 0,
      alertes: 0,
    });
    expect(first.sent).toEqual([
      {
        id: "renvoyer-demandes",
        events: [expect.objectContaining({ name: leadReceived.name, data: { leadId }, id: reprocessEventId(leadId) })],
      },
    ]);

    h.clock.advance(20 * MINUTE);
    const second = createFakeStep(h.clock);
    expect(await handleSurveillance({ step: second, deps: h.deps })).toEqual({
      renvoyees: 0,
      complements: 0,
      alertes: 1,
    });
    expect(second.sent).toHaveLength(0);
    expect(h.telegram.sent.filter((m) => m.text.includes("Lead non traité"))).toHaveLength(1);

    expect(await handleSurveillance({ step: createFakeStep(h.clock), deps: h.deps })).toEqual({
      renvoyees: 0,
      complements: 0,
      alertes: 0,
    });
  });

  it("complément reçu mais jamais réévalué : renvoyé une seule fois", async () => {
    await setup();
    const leadId = await ingestCase("C09");
    await processLead(h.deps, leadId);
    await completeWith(leadId, { surfaceM2: 52 });
    const receivedAt = (await loadLeadRow(h.db, leadId)).complementReceivedAt!.toISOString();

    h.clock.advance(5 * MINUTE);
    expect(await handleSurveillance({ step: createFakeStep(h.clock), deps: h.deps })).toMatchObject({ complements: 0 });

    h.clock.advance(10 * MINUTE);
    const step = createFakeStep(h.clock);
    expect(await handleSurveillance({ step, deps: h.deps })).toMatchObject({ complements: 1 });
    expect(step.sent).toEqual([
      {
        id: "renvoyer-complements",
        events: [
          expect.objectContaining({
            name: complementReceived.name,
            data: { leadId },
            id: complementReprocessEventId(leadId, receivedAt),
          }),
        ],
      },
    ]);
    expect(await eventsOf(h.db, leadId, "retraitement")).toHaveLength(1);

    expect(await handleSurveillance({ step: createFakeStep(h.clock), deps: h.deps })).toMatchObject({ complements: 0 });
  });

  it("complément déjà réévalué (encore incomplet) : rien n'est renvoyé", async () => {
    await setup();
    const leadId = await ingestCase("C10");
    await processLead(h.deps, leadId);
    await completeWith(leadId, { desiredDateText: "la semaine prochaine" });
    await handleComplementReceived({ leadId, step: createFakeStep(h.clock), deps: h.deps });
    expect((await loadLeadRow(h.db, leadId)).status).toBe("a_completer");

    h.clock.advance(30 * MINUTE);
    expect(await handleSurveillance({ step: createFakeStep(h.clock), deps: h.deps })).toMatchObject({ complements: 0 });
    expect(await eventsOf(h.db, leadId, "retraitement")).toHaveLength(0);
  });

  it("agent arrêté : aucun renvoi", async () => {
    await setup();
    await ingestCase("C13");
    await stopAgent();
    h.clock.advance(15 * MINUTE);
    const step = createFakeStep(h.clock);
    expect(await handleSurveillance({ step, deps: h.deps })).toMatchObject({ renvoyees: 0, complements: 0 });
    expect(step.sent).toHaveLength(0);
  });
});

describe("échecs", () => {
  it("onFailure : ligne rouge dans agent_runs, événement sur la fiche, équipe prévenue", async () => {
    await setup();
    const leadId = await ingestCase("C13");
    await handleCollecteFailure({ leadId, error: new Error("panne du géocodeur"), getDeps: () => h.deps });

    const runs = await h.db.select().from(agentRuns).where(eq(agentRuns.leadId, leadId));
    expect(runs.map((r) => r.status)).toEqual(["erreur"]);
    expect(await eventsOf(h.db, leadId, "erreur_traitement")).toHaveLength(1);
    expect(h.telegram.sent.some((m) => m.text.includes(`/leads/${leadId}`))).toBe(true);
  });

  it("onFailure sans base accessible : ne lève jamais", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(
      handleCollecteFailure({
        leadId: null,
        error: new Error("x"),
        getDeps: () => {
          throw new Error("Variable d'environnement manquante : DATABASE_URL");
        },
      }),
    ).resolves.toBeUndefined();
  });
});

describe("validation-traiter-decision", () => {
  async function pendingApproval(): Promise<{ approvalId: string; ownerId: string; leadId: string }> {
    const leadId = await ingestCase("C13");
    await processLead(h.deps, leadId);
    const [approval] = await h.db.select().from(approvals).where(eq(approvals.leadId, leadId));
    const [owner] = await h.db.select({ id: users.id }).from(users).limit(1);
    return { approvalId: approval.id, ownerId: owner.id, leadId };
  }

  it("message validé : envoyé une seule fois, même si l'événement est rejoué", async () => {
    await setup({ approveTemplates: false });
    const { approvalId, ownerId, leadId } = await pendingApproval();
    expect(h.sms.sent.length + h.email.sent.length).toBe(0);

    await decideApproval(h.db, { approvalId, decision: "valide", userId: ownerId });
    const deps = { db: h.db, messaging: h.deps.messaging };
    const first = await handleApprovalDecided({ approvalId, step: createFakeStep(), deps });
    expect(first.outcome).toBe("envoye");
    const replay = await handleApprovalDecided({ approvalId, step: createFakeStep(), deps });
    expect(replay.outcome).toBe("envoye");
    expect(h.sms.sent.length + h.email.sent.length).toBe(1);
    const [message] = await h.db.select().from(messages).where(eq(messages.leadId, leadId));
    expect(message.status).toBe("envoye");
  });

  it("message refusé : bloqué, rien ne part", async () => {
    await setup({ approveTemplates: false });
    const { approvalId, ownerId } = await pendingApproval();
    await decideApproval(h.db, { approvalId, decision: "refuse", comment: "Ton à revoir", userId: ownerId });
    const result = await handleApprovalDecided({
      approvalId,
      step: createFakeStep(),
      deps: { db: h.db, messaging: h.deps.messaging },
    });
    expect(result.outcome).toBe("refuse");
    expect(h.sms.sent.length + h.email.sent.length).toBe(0);
  });

  it("proposition de l'agent 4 validée : appliquée chez Meta dans une seconde étape (message : jamais)", async () => {
    await setup({ approveTemplates: false });
    const { approvalId: messageApproval, ownerId } = await pendingApproval();
    await decideApproval(h.db, { approvalId: messageApproval, decision: "valide", userId: ownerId });
    const applied: string[] = [];
    const applyAd = async (id: string) => {
      applied.push(id);
      return { outcome: "applique" as const, message: "Pub mise en pause chez Meta." };
    };
    const deps = { db: h.db, messaging: h.deps.messaging };
    expect((await handleApprovalDecided({ approvalId: messageApproval, step: createFakeStep(), deps, applyAd })).outcome).toBe("envoye");
    expect(applied).toEqual([]);

    const [pub] = await h.db
      .insert(approvals)
      .values({ type: "pub", objectType: "pub_pause", objectId: "120005", summary: "Couper", proposedBy: "pub", status: "valide", decidedBy: ownerId, decidedAt: new Date() })
      .returning({ id: approvals.id });
    const step = createFakeStep();
    const result = await handleApprovalDecided({ approvalId: pub.id, step, deps, applyAd });
    expect(result).toMatchObject({ outcome: "ignore", pub: { outcome: "applique" } });
    expect(applied).toEqual([pub.id]);
  });

  it("validation introuvable : erreur définitive", async () => {
    await setup();
    await expect(
      handleApprovalDecided({
        approvalId: "7b0f0c5e-1c2d-4e5f-8a9b-0c1d2e3f4a5b",
        step: createFakeStep(),
        deps: { db: h.db, messaging: h.deps.messaging },
      }),
    ).rejects.toBeInstanceOf(NonRetriableError);
  });

  it("échec définitif : l'équipe est prévenue avec le lien de la file « À valider »", async () => {
    await setup();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await handleApprovalFailure({ error: new Error("fournisseur en panne"), getDeps: () => h.deps });
    expect(h.telegram.sent.some((m) => m.text.includes("/a-valider"))).toBe(true);
  });
});
