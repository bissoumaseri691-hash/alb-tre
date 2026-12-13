/**
 * Phase 3c — demandes d'avis Google : J+1 puis une relance à J+5, à tous les clients ; critère
 * d'acceptation « demande d'avis envoyée pour 100 % des missions terminées ».
 */
import { and, eq, like } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findJobsForReview, reviewMessageKey, runReviewRequest, type RelancesDeps } from "@/agents/relances";
import { handleReviewRequests } from "@/agents/relances/functions";
import { leadEvents, messages, templates } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { insertContact, insertLead, insertUser } from "@/lib/crm/test-fixtures";
import { addJobPhotos, completeJob, createJob } from "@/lib/jobs";
import { createFakeEmailProvider, createFakeSmsProvider, seedDefaultTemplates, type FakeEmailProvider } from "@/lib/messaging";
import { resetEnvCache, testEnvValues } from "@/lib/messaging/test-fixtures";
import { createFakeTelegramClient, type FakeTelegramClient } from "@/lib/notify";
import { getSetting, seedDefaultSettings, setSetting } from "@/lib/settings";
import type { StepTools } from "@/inngest/steps";

const DAY = 86_400_000;
const REVIEW_LINK = "https://g.page/r/exemple-albatre/review";

let t: TestDb;
let ownerId: string;
let email: FakeEmailProvider;
let telegram: FakeTelegramClient;
let clock = new Date();

beforeAll(async () => {
  for (const [k, v] of Object.entries(testEnvValues())) vi.stubEnv(k, v);
  resetEnvCache();
  t = await createTestDb();
  await seedDefaultSettings(t.db);
  await seedDefaultTemplates(t.db);
  ownerId = (await insertUser(t.db, { role: "proprietaire", telegramChatId: "900000001" })).id;
  const agents = await getSetting(t.db, "agents");
  await setSetting(t.db, "agents", { ...agents, simulationGlobale: false, agents: { ...agents.agents, relances: { actif: true, simulation: false, critique: false } } }, null);
  const societe = await getSetting(t.db, "societe");
  await setSetting(t.db, "societe", { ...societe, nom: "Albâtre", lienAvisGoogle: REVIEW_LINK }, null);
  for (const key of ["avis_demande", "avis_relance"]) {
    await t.db.update(templates).set({ approvedAt: new Date(), approvedBy: ownerId }).where(eq(templates.key, key));
  }
});

afterAll(async () => {
  await t.close();
  vi.unstubAllEnvs();
  resetEnvCache();
});

beforeEach(() => {
  email = createFakeEmailProvider();
  telegram = createFakeTelegramClient();
});

function deps(): RelancesDeps {
  const now = () => clock;
  return { db: t.db, messaging: { db: t.db, email, sms: createFakeSmsProvider(), now }, telegram, appUrl: "https://app.exemple.fr", now };
}

/** Intervention terminée (photo « après » jointe) ; renvoie son id et sa date de fin. */
async function completedJob(contactValues: Record<string, unknown> = {}) {
  const completedAt = new Date();
  const contact = await insertContact(t.db, {
    firstName: "Léa",
    email: `client${Math.random().toString(36).slice(2, 8)}@exemple.fr`,
    consentAt: completedAt,
    consentText: "J'accepte d'être recontactée.",
    ...contactValues,
  });
  const lead = await insertLead(t.db, { contactId: contact.id, status: "signe", service: "vitres", city: "Melun" });
  const job = await createJob(t.db, { leadId: lead.id, scheduledAt: completedAt, teamUserIds: [ownerId], userId: ownerId, now: completedAt });
  await addJobPhotos(t.db, { jobId: job.id, moment: "apres", paths: [`interventions/${job.id}/apres/a.jpg`] });
  await completeJob(t.db, { jobId: job.id, userId: ownerId, now: completedAt });
  return { jobId: job.id, leadId: lead.id, completedAt };
}

const at = (from: Date, days: number) => new Date(from.getTime() + days * DAY + 3_600_000);

async function reviewMessages(jobId: string) {
  return t.db.select().from(messages).where(like(messages.idempotencyKey, `avis:${jobId}:%`));
}

describe("demandes d'avis", () => {
  it("J+1 avec le lien d'avis, une relance à J+5, puis plus rien", async () => {
    const { jobId, completedAt } = await completedJob();
    clock = at(completedAt, 0);
    expect(await runReviewRequest(deps(), jobId)).toEqual({ status: "rien_a_faire" });
    clock = at(completedAt, 1);
    expect(await runReviewRequest(deps(), jobId)).toEqual({ status: "fait", stage: "j1" });
    expect(await runReviewRequest(deps(), jobId)).toEqual({ status: "rien_a_faire" });
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0].text).toContain(REVIEW_LINK);
    expect(email.sent[0].text.startsWith("Bonjour")).toBe(true);
    expect(email.sent[0].text).not.toContain("Assistant automatique");
    // Règles Google : ni tri selon la satisfaction, ni contrepartie.
    expect(email.sent[0].text).not.toMatch(/satisfait|réduction|remise|cadeau|offert/i);
    clock = at(completedAt, 5);
    expect(await runReviewRequest(deps(), jobId)).toEqual({ status: "fait", stage: "j5" });
    clock = at(completedAt, 7);
    expect(await runReviewRequest(deps(), jobId)).toEqual({ status: "termine" });
    expect((await reviewMessages(jobId)).map((m) => m.idempotencyKey).sort()).toEqual([reviewMessageKey(jobId, "j1"), reviewMessageKey(jobId, "j5")]);
  });

  it("100 % des interventions terminées reçoivent une demande (vérification horaire)", async () => {
    const done = [await completedJob(), await completedJob(), await completedJob()];
    clock = at(done[2].completedAt, 1);
    const ran: string[] = [];
    const step: StepTools = {
      run: async (id, fn) => {
        ran.push(id);
        return fn();
      },
      sleepUntil: async () => {},
      sendEvent: async () => undefined,
    };
    await handleReviewRequests({ step, deps: deps() });
    for (const j of done) {
      expect(ran).toContain(`avis-${j.jobId}`);
      expect(await reviewMessages(j.jobId)).toHaveLength(1);
    }
    expect(await findJobsForReview({ db: t.db, now: () => at(done[2].completedAt, 30) })).toEqual([]);
  });

  it("sans lien d'avis réglé : rien ne part, l'équipe est prévenue une fois ; la demande part ensuite", async () => {
    const societe = await getSetting(t.db, "societe");
    await setSetting(t.db, "societe", { ...societe, lienAvisGoogle: "" }, null);
    try {
      const { jobId, leadId, completedAt } = await completedJob();
      clock = at(completedAt, 1);
      expect(await runReviewRequest(deps(), jobId)).toEqual({ status: "differe", reason: "lien_absent" });
      expect(await runReviewRequest(deps(), jobId)).toEqual({ status: "differe", reason: "lien_absent" });
      expect(telegram.sent.filter((m) => m.text.includes("lien d'avis"))).toHaveLength(1);
      expect(await reviewMessages(jobId)).toHaveLength(0);
      await setSetting(t.db, "societe", societe, null);
      expect(await runReviewRequest(deps(), jobId)).toEqual({ status: "fait", stage: "j1" });
      expect(await t.db.select().from(leadEvents).where(and(eq(leadEvents.leadId, leadId), eq(leadEvents.type, "avis_demande")))).toHaveLength(1);
    } finally {
      await setSetting(t.db, "societe", societe, null);
    }
  });

  it("opposition ou consentement absent : arrêt, rien n'est envoyé", async () => {
    const opposed = await completedJob({ oppositionAt: new Date() });
    clock = at(opposed.completedAt, 1);
    expect(await runReviewRequest(deps(), opposed.jobId)).toEqual({ status: "arrete", reason: "opposition" });
    const noConsent = await completedJob({ consentAt: null, consentText: null });
    clock = at(noConsent.completedAt, 1);
    expect(await runReviewRequest(deps(), noConsent.jobId)).toEqual({ status: "arrete", reason: "consentement_absent" });
    expect(email.sent).toHaveLength(0);
  });
});
