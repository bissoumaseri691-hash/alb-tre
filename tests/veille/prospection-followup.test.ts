/**
 * Phase 5b-2 — relances de la prospection par email : au plus deux, dans la même conversation,
 * chacune validée dans « À valider », arrêtées dès que le prospect bouge ou répond.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handleProspectFollowUps } from "@/agents/veille/functions";
import { approvals, contacts, leadEvents, leads, messages, optOuts, templates, type Lead } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import type { StepTools } from "@/inngest/steps";
import { decideApproval, processApprovalDecision } from "@/lib/approvals";
import { insertUser } from "@/lib/crm/test-fixtures";
import { createFakeLlmClient } from "@/lib/ai";
import { createFakeEmailProvider, createFakeSmsProvider, type EmailMessage, type EmailProvider, type MessagingDeps } from "@/lib/messaging";
import { resetEnvCache, testEnvValues } from "@/lib/messaging/test-fixtures";
import { createFakeTelegramClient } from "@/lib/notify";
import { setSetting, SETTINGS_DEFAULTS } from "@/lib/settings";
import { prepareProspectEmail } from "@/lib/veille/prospection";
import {
  dueFollowUp,
  followUpIdempotencyKey,
  prepareDueProspectFollowUps,
  PROSPECTION_FOLLOW_UP_EVENT_TYPE,
  type ProspectFollowUpDeps,
  type ProspectionEmailRow,
} from "@/lib/veille/prospection-followup";

const APP_URL = "https://app.exemple.fr";
// Lundi 7 décembre 2026, 10 h à Paris ; relance due le vendredi 11 (4 jours), dernier email le 18.
const MONDAY = new Date("2026-12-07T09:00:00Z");
const THURSDAY = new Date("2026-12-10T07:00:00Z");
const FRIDAY = new Date("2026-12-11T07:00:00Z");
const NEXT_FRIDAY = new Date("2026-12-18T07:00:00Z");

const DEFAULT_AGENTS = SETTINGS_DEFAULTS.agents;
/** Agent 5 allumé, sans simulation. */
const AGENTS_ON = {
  ...DEFAULT_AGENTS,
  simulationGlobale: false,
  agents: { ...DEFAULT_AGENTS.agents, veille: { ...DEFAULT_AGENTS.agents.veille, actif: true } },
};

let t: TestDb;
let clock: Date;
let box: EmailProvider & { sent: EmailMessage[] };
let owner: { id: string; fullName: string | null };

/** Boîte SMTP factice qui rend un Message-ID, comme la vraie. */
function smtpBox(): EmailProvider & { sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return {
    sent,
    async send(m) {
      sent.push(m);
      return { providerId: `<m${sent.length}@albatre-exemple.fr>` };
    },
  };
}

beforeAll(async () => {
  for (const [k, v] of Object.entries(testEnvValues())) vi.stubEnv(k, v);
  resetEnvCache();
  t = await createTestDb();
});

afterAll(async () => {
  await t.close();
  vi.unstubAllEnvs();
  resetEnvCache();
});

beforeEach(async () => {
  for (const table of [leadEvents, messages, approvals, optOuts, leads, contacts, templates]) await t.db.delete(table);
  await setSetting(t.db, "societe", { ...SETTINGS_DEFAULTS.societe, nom: "Albâtre", telephone: "01 64 00 00 00" }, null);
  await setSetting(t.db, "agents", AGENTS_ON, null);
  await setSetting(t.db, "veille", { ...SETTINGS_DEFAULTS.veille, emailsProspectionParJour: 20, relanceProspectionJours: 4, derniereProspectionJours: 7 }, null);
  box = smtpBox();
  clock = MONDAY;
  const user = await insertUser(t.db, { role: "proprietaire", fullName: "Camille Martin" });
  owner = { id: user.id, fullName: user.fullName };
});

function messaging(): MessagingDeps {
  return { db: t.db, email: createFakeEmailProvider(), sms: createFakeSmsProvider(), prospectionEmail: box, now: () => clock };
}

function deps(overrides: Partial<ProspectFollowUpDeps> = {}): ProspectFollowUpDeps {
  return { messaging: messaging(), appUrl: APP_URL, mailboxReady: true, ...overrides };
}

let refCounter = 0;

async function prospect(source: "veille_rnic" | "veille_bodacc" = "veille_rnic", company = "CABINET EXEMPLE IMMOBILIER"): Promise<Lead> {
  refCounter += 1;
  const [contact] = await t.db.insert(contacts).values({ type: "pro", companyName: company, siret: "123456789" }).returning();
  const veille = source === "veille_rnic" ? { source, name: company, coproCount: 12 } : { source, name: company, city: "Melun" };
  const [lead] = await t.db
    .insert(leads)
    .values({
      contactId: contact.id,
      source,
      sourceRef: `relance-${refCounter}`,
      status: "nouveau",
      segment: source === "veille_rnic" ? "copropriete" : "bureaux_commerces",
      service: source === "veille_rnic" ? "vitres_copropriete" : "vitres_professionnels",
      city: "Melun",
      rawPayload: { veille },
    })
    .returning();
  return lead;
}

async function decide(approvalId: string, decision: "valide" | "refuse" = "valide") {
  const comment = decision === "refuse" ? "Il a déjà répondu dans la boîte de la société." : null;
  await decideApproval(t.db, { approvalId, decision, userId: owner.id, comment }, { now: clock });
  return processApprovalDecision({ db: t.db, messaging: messaging() }, approvalId);
}

/** Premier email préparé et envoyé le lundi (à l'heure donnée). */
async function firstEmailSent(lead: Lead, at: Date = MONDAY) {
  clock = at;
  const out = await prepareProspectEmail(
    { messaging: messaging(), appUrl: APP_URL, mailboxReady: true },
    { leadId: lead.id, email: `contact-${lead.sourceRef}@cabinet-exemple.fr`, user: owner },
  );
  expect((await decide(out.approvalId)).outcome).toBe("envoye");
}

async function runAt(at: Date, d: ProspectFollowUpDeps = deps()) {
  clock = at;
  return prepareDueProspectFollowUps(d);
}

async function followUpOf(lead: Lead, stage: "relance" | "derniere") {
  const [row] = await t.db.select().from(messages).where(eq(messages.idempotencyKey, followUpIdempotencyKey(lead.id, stage)));
  return row;
}

describe("étape due (calcul pur)", () => {
  const sent = (templateKey: string, at: string, status: ProspectionEmailRow["status"] = "envoye"): ProspectionEmailRow => ({
    templateKey,
    status,
    subject: "Vitres des parties communes",
    sentBy: "u",
    sentAt: status === "envoye" ? new Date(at) : null,
  });
  const opts = (today: string) => ({ relanceDays: 4, derniereDays: 7, today, timeZone: "Europe/Paris" });

  it("relance à J+4 en jours de calendrier, puis dernier email à J+7 après la relance", () => {
    const first = sent("prospection_syndic", "2026-12-07T09:00:00Z");
    expect(dueFollowUp([first], opts("2026-12-10"))).toBeNull();
    expect(dueFollowUp([first], opts("2026-12-11"))?.stage).toBe("relance");
    const relance = sent("prospection_relance", "2026-12-11T08:00:00Z");
    expect(dueFollowUp([first, relance], opts("2026-12-17"))).toBeNull();
    expect(dueFollowUp([first, relance], opts("2026-12-18"))?.stage).toBe("derniere");
    expect(dueFollowUp([first, relance, sent("prospection_derniere", "2026-12-18T08:00:00Z")], opts("2026-12-30"))).toBeNull();
  });

  it("rien si un email n'est pas parti, si un brouillon attend, si le délai est à 0 ou largement dépassé", () => {
    const first = sent("prospection_entreprise", "2026-12-07T09:00:00Z");
    expect(dueFollowUp([sent("prospection_syndic", "", "bloque")], opts("2026-12-11"))).toBeNull();
    expect(dueFollowUp([sent("prospection_syndic", "", "simule")], opts("2026-12-11"))).toBeNull();
    expect(dueFollowUp([first, sent("prospection_relance", "", "en_attente_validation")], opts("2026-12-20"))).toBeNull();
    expect(dueFollowUp([first, sent("prospection_relance", "", "bloque")], opts("2026-12-20"))).toBeNull();
    expect(dueFollowUp([first], { ...opts("2026-12-11"), relanceDays: 0 })).toBeNull();
    // Agent arrêté longtemps : au-delà de dix jours de retard, plus de relance.
    expect(dueFollowUp([first], opts("2026-12-21"))?.stage).toBe("relance");
    expect(dueFollowUp([first], opts("2026-12-22"))).toBeNull();
  });
});

describe("relances préparées chaque jour ouvré", () => {
  it("parcours complet : relance puis dernier email, validés un par un, dans la même conversation", async () => {
    const lead = await prospect();
    await firstEmailSent(lead);
    expect(box.sent).toHaveLength(1);
    expect(box.sent[0].thread).toBeUndefined();

    expect(await runAt(THURSDAY)).toMatchObject({ status: "ok", relances: 0 });
    expect(await runAt(FRIDAY)).toMatchObject({ status: "ok", relances: 1, dernieres: 0, echecs: 0 });

    const relance = await followUpOf(lead, "relance");
    expect(relance).toMatchObject({ status: "en_attente_validation", templateKey: "prospection_relance", sentBy: owner.id });
    // Même objet que le premier email : la relance arrive dans la même conversation.
    expect(relance.subject).toBe("Vitres des parties communes");
    expect(relance.content.startsWith("Bonjour,\n\nJe reviens vers vous pour les vitres des parties communes de vos immeubles, au cas où mon premier message serait passé inaperçu.")).toBe(true);
    expect(relance.content).toContain("Bien cordialement,\n\nCamille Martin\nAlbâtre\n");
    expect(relance.content).not.toMatch(/assistant/i);
    const [approval] = await t.db.select().from(approvals).where(eq(approvals.id, relance.approvalId!));
    expect(approval).toMatchObject({ type: "email_prospection", status: "en_attente", proposedBy: owner.id });
    expect(approval.summary).toBe("Relance de prospection à CABINET EXEMPLE IMMOBILIER : vérifiez d'abord dans la boîte de la société qu'il n'a pas déjà répondu.");
    const events = await t.db.select().from(leadEvents).where(eq(leadEvents.type, PROSPECTION_FOLLOW_UP_EVENT_TYPE));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ leadId: lead.id, actorType: "agent", actorId: "veille" });
    expect(JSON.stringify(events[0].data)).not.toContain("@");

    // Vérification rejouée le même jour : rien de plus.
    expect(await runAt(FRIDAY)).toMatchObject({ relances: 0, dernieres: 0 });
    expect(box.sent).toHaveLength(1);

    clock = new Date("2026-12-11T08:00:00Z");
    expect((await decide(relance.approvalId!)).outcome).toBe("envoye");
    expect(box.sent).toHaveLength(2);
    expect(box.sent[1].subject).toBe("Vitres des parties communes");
    expect(box.sent[1].thread).toEqual({ inReplyTo: "<m1@albatre-exemple.fr>", references: ["<m1@albatre-exemple.fr>"] });
    // Pied de page de la prospection (source de l'adresse, désinscription) comme le premier email.
    expect(box.sent[1].text).toContain("/desinscription");

    expect(await runAt(new Date("2026-12-17T07:00:00Z"))).toMatchObject({ relances: 0, dernieres: 0 });
    expect(await runAt(NEXT_FRIDAY)).toMatchObject({ relances: 0, dernieres: 1 });
    const derniere = await followUpOf(lead, "derniere");
    expect(derniere.content).toContain("Je vous écris une dernière fois pour les vitres des parties communes de vos immeubles");
    const [last] = await t.db.select().from(approvals).where(eq(approvals.id, derniere.approvalId!));
    expect(last.summary.startsWith("Dernier email de prospection à CABINET EXEMPLE IMMOBILIER")).toBe(true);
    clock = new Date("2026-12-18T08:00:00Z");
    await decide(derniere.approvalId!);
    expect(box.sent[2].thread).toEqual({
      inReplyTo: "<m2@albatre-exemple.fr>",
      references: ["<m1@albatre-exemple.fr>", "<m2@albatre-exemple.fr>"],
    });

    // Plus rien ensuite.
    expect(await runAt(new Date("2026-12-28T07:00:00Z"))).toMatchObject({ relances: 0, dernieres: 0 });
    expect(await t.db.select().from(messages).where(eq(messages.leadId, lead.id))).toHaveLength(3);
  });

  it("société nouvelle : « les vitres de vos locaux », objet du premier email", async () => {
    const lead = await prospect("veille_bodacc", "BOULANGERIE DU CENTRE");
    await firstEmailSent(lead);
    await runAt(FRIDAY);
    const relance = await followUpOf(lead, "relance");
    expect(relance.subject).toBe("Vitres de vos locaux");
    expect(relance.content).toContain("Je reviens vers vous pour les vitres de vos locaux,");
  });

  it("relance refusée dans « À valider » : pas de dernier email", async () => {
    const lead = await prospect();
    await firstEmailSent(lead);
    await runAt(FRIDAY);
    await decide((await followUpOf(lead, "relance")).approvalId!, "refuse");
    expect(await runAt(NEXT_FRIDAY)).toMatchObject({ relances: 0, dernieres: 0 });
    expect(box.sent).toHaveLength(1);
  });

  it("arrêt : prospect déplacé dans le pipeline, message entrant, opposition", async () => {
    const moved = await prospect();
    const answered = await prospect();
    const opposed = await prospect();
    for (const lead of [moved, answered, opposed]) await firstEmailSent(lead);
    await t.db.update(leads).set({ status: "contacte" }).where(eq(leads.id, moved.id));
    await t.db.insert(messages).values({
      leadId: answered.id,
      contactId: answered.contactId,
      direction: "entrant",
      channel: "email",
      content: "Merci, pas pour le moment.",
      status: "recu",
    });
    await t.db.update(contacts).set({ oppositionAt: MONDAY }).where(eq(contacts.id, opposed.contactId));

    expect(await runAt(FRIDAY)).toMatchObject({ status: "ok", relances: 0 });
    expect(await t.db.select().from(approvals).where(eq(approvals.status, "en_attente"))).toHaveLength(0);
  });

  it("plafond du jour : les plus anciennes d'abord, le reste attend le lendemain", async () => {
    const early = await prospect();
    const late = await prospect();
    await firstEmailSent(early, new Date("2026-12-07T08:00:00Z"));
    await firstEmailSent(late, new Date("2026-12-07T10:00:00Z"));
    await setSetting(t.db, "veille", { ...SETTINGS_DEFAULTS.veille, emailsProspectionParJour: 1, relanceProspectionJours: 4, derniereProspectionJours: 7 }, null);

    expect(await runAt(FRIDAY)).toMatchObject({ status: "ok", relances: 1, reportees: 1 });
    expect(await followUpOf(early, "relance")).toBeDefined();
    expect(await followUpOf(late, "relance")).toBeUndefined();
    expect(await runAt(new Date("2026-12-11T15:00:00Z"))).toMatchObject({ status: "plafond", relances: 0, reportees: 1 });
    expect(await runAt(new Date("2026-12-14T07:00:00Z"))).toMatchObject({ status: "ok", relances: 1 });
    expect(await followUpOf(late, "relance")).toBeDefined();
  });

  it("rien n'est préparé : agent 5 arrêté, relances coupées (0), boîte d'envoi absente", async () => {
    const lead = await prospect();
    await firstEmailSent(lead);

    await setSetting(t.db, "agents", { ...AGENTS_ON, agents: { ...AGENTS_ON.agents, veille: { ...AGENTS_ON.agents.veille, actif: false } } }, null);
    expect(await runAt(FRIDAY)).toMatchObject({ status: "agent_arrete", relances: 0 });
    await setSetting(t.db, "agents", AGENTS_ON, null);

    await setSetting(t.db, "veille", { ...SETTINGS_DEFAULTS.veille, relanceProspectionJours: 0 }, null);
    expect(await runAt(FRIDAY)).toMatchObject({ status: "coupe", relances: 0 });
    await setSetting(t.db, "veille", { ...SETTINGS_DEFAULTS.veille }, null);

    expect(await runAt(FRIDAY, deps({ mailboxReady: false }))).toMatchObject({ status: "boite_absente", relances: 0 });
    expect(await followUpOf(lead, "relance")).toBeUndefined();
  });

  it("fonction planifiée : un seul message Telegram (nombre et lien), rien quand il n'y a rien", async () => {
    await insertUser(t.db, { role: "proprietaire", telegramChatId: "42" });
    const telegram = createFakeTelegramClient();
    const step: StepTools = { run: async (_id, fn) => fn(), sleepUntil: async () => {}, sendEvent: async () => {} };
    const notify = { db: t.db, telegram, appUrl: APP_URL };
    // Aucun prospect « Nouveau » : la recherche d'emails n'appelle ni l'IA ni aucun site.
    const finder = {
      llm: createFakeLlmClient([]),
      fetchPage: async () => {
        throw new Error("aucune page ne doit être lue");
      },
      resolveMx: async () => [],
      fetchDirectory: async () => ({ ok: true, status: 200, json: async () => ({ results: [], total_pages: 0 }) }),
      sleep: async () => {},
    };
    const lead = await prospect();
    await firstEmailSent(lead);

    clock = THURSDAY;
    expect(await handleProspectFollowUps({ step, deps: { ...deps(), ...finder, notify } })).toMatchObject({ relances: 0 });
    expect(telegram.sent).toHaveLength(0);

    clock = FRIDAY;
    expect(await handleProspectFollowUps({ step, deps: { ...deps(), ...finder, notify } })).toMatchObject({ relances: 1 });
    expect(telegram.sent).toHaveLength(1);
    expect(telegram.sent[0].text).toContain(`${APP_URL}/a-valider`);
    expect(telegram.sent[0].text).not.toContain("CABINET");
    expect(telegram.sent[0].text).not.toContain("@");
  });
});
