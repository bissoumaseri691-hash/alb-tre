/**
 * Email récapitulatif du matin (étape 6f) : heure d'envoi dans le fuseau des réglages, contenu
 * (sans coordonnées de client), envoi une seule fois par jour et par propriétaire, échecs et
 * reprise, aperçu sans écriture, fonction Inngest.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agentRuns, approvals, contacts, leadEvents, leads, messages, settings, users } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { functions } from "@/inngest/functions";
import { RECAP_FUNCTION_ID, handleMorningRecap } from "@/inngest/recap";
import type { StepTools } from "@/inngest/steps";
import { createFakeEmailProvider, type FakeEmailProvider } from "@/lib/messaging";
import {
  RECAP_CATCH_UP_MS,
  RECAP_LIST_LIMIT,
  RECAP_MAX_ATTEMPTS,
  buildMorningRecapEmail,
  collectMorningRecap,
  findDueRecapSlot,
  lastRecapStatus,
  latestRecapSlot,
  previewMorningRecap,
  recapIdempotencyKey,
  recapSlotOn,
  runMorningRecap,
  type MorningRecapData,
  type RecapDeps,
} from "@/lib/recap";
import { SETTINGS_DEFAULTS, seedDefaultSettings, setSetting } from "@/lib/settings";

const PARIS = { time: "07:30", timeZone: "Europe/Paris" };
/** Vendredi 4 décembre 2026, 07:30 à Paris (UTC+1). */
const SLOT_AT = new Date("2026-12-04T06:30:00.000Z");
const HOUR = 60 * 60_000;
const APP_URL = "https://app.exemple.fr";

describe("heure d'envoi (fonctions pures)", () => {
  it("créneau du jour : période de la veille à l'heure réglée, en heure locale", () => {
    const slot = recapSlotOn({ year: 2026, month: 12, day: 4 }, PARIS);
    expect(slot.date).toBe("2026-12-04");
    expect(slot.scheduledAt.toISOString()).toBe("2026-12-04T06:30:00.000Z");
    expect(slot.periodStart.toISOString()).toBe("2026-12-03T06:30:00.000Z");
  });

  it("dû à l'heure réglée et pendant le rattrapage, pas avant ni après", () => {
    expect(findDueRecapSlot(new Date(SLOT_AT.getTime() - 60_000), PARIS)).toBeNull();
    expect(findDueRecapSlot(SLOT_AT, PARIS)?.date).toBe("2026-12-04");
    expect(findDueRecapSlot(new Date(SLOT_AT.getTime() + RECAP_CATCH_UP_MS - 1), PARIS)?.date).toBe("2026-12-04");
    expect(findDueRecapSlot(new Date(SLOT_AT.getTime() + RECAP_CATCH_UP_MS), PARIS)).toBeNull();
  });

  it("heure réglée tard le soir : rattrapage après minuit sur le créneau de la veille", () => {
    const prefs = { time: "23:30", timeZone: "Europe/Paris" };
    // 5 décembre, 00:30 à Paris.
    const slot = findDueRecapSlot(new Date("2026-12-04T23:30:00.000Z"), prefs);
    expect(slot?.date).toBe("2026-12-04");
    expect(slot?.scheduledAt.toISOString()).toBe("2026-12-04T22:30:00.000Z");
  });

  it("passage à l'heure d'été : la période ne dure que 23 heures", () => {
    const slot = recapSlotOn({ year: 2026, month: 3, day: 29 }, PARIS);
    expect(slot.scheduledAt.toISOString()).toBe("2026-03-29T05:30:00.000Z");
    expect(slot.scheduledAt.getTime() - slot.periodStart.getTime()).toBe(23 * HOUR);
  });

  it("autre fuseau des réglages (La Réunion, UTC+4)", () => {
    const slot = findDueRecapSlot(new Date("2026-12-04T03:35:00.000Z"), { time: "07:30", timeZone: "Indian/Reunion" });
    expect(slot?.scheduledAt.toISOString()).toBe("2026-12-04T03:30:00.000Z");
  });

  it("aperçu : dernier créneau passé (celui de la veille tant que l'heure n'est pas venue)", () => {
    expect(latestRecapSlot(new Date(SLOT_AT.getTime() - 60_000), PARIS).date).toBe("2026-12-03");
    expect(latestRecapSlot(SLOT_AT, PARIS).date).toBe("2026-12-04");
  });

  it("heure invalide refusée", () => {
    expect(() => recapSlotOn({ year: 2026, month: 12, day: 4 }, { time: "7h30", timeZone: "Europe/Paris" })).toThrow();
  });
});

// ---------------------------------------------------------------------------
// Base de test
// ---------------------------------------------------------------------------

let t: TestDb;
const ownerId = randomUUID();
const secondOwnerId = randomUUID();
const inactiveOwnerId = randomUUID();
const employeeId = randomUUID();

beforeAll(async () => {
  t = await createTestDb();
  await t.db.insert(users).values([
    { id: ownerId, email: "Patron@Exemple.fr", role: "proprietaire" },
    { id: secondOwnerId, email: "associe@exemple.fr", role: "proprietaire" },
    { id: inactiveOwnerId, email: "ancien@exemple.fr", role: "proprietaire", active: false },
    { id: employeeId, email: "employe@exemple.fr", role: "employe" },
  ]);
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  await t.db.delete(messages);
  await t.db.delete(approvals);
  await t.db.delete(agentRuns);
  await t.db.delete(leadEvents);
  await t.db.delete(leads);
  await t.db.delete(contacts);
  await t.db.delete(settings);
  await seedDefaultSettings(t.db);
  await setSetting(t.db, "societe", { ...SETTINGS_DEFAULTS.societe, nom: "Nettoyage Test" }, null);
});

type LeadInput = {
  firstName?: string | null;
  service?: string | null;
  status?: (typeof leads.$inferInsert)["status"];
  receivedAt?: Date;
  complementReceivedAt?: Date | null;
};

async function addLead(input: LeadInput = {}): Promise<string> {
  const [contact] = await t.db
    .insert(contacts)
    .values({
      firstName: input.firstName === undefined ? "Claire" : input.firstName,
      lastName: "Durandel",
      email: "claire.durandel@example.fr",
      phone: "06 39 98 12 34",
      addressRaw: "12 rue des Lilas",
    })
    .returning({ id: contacts.id });
  const [lead] = await t.db
    .insert(leads)
    .values({
      contactId: contact.id,
      source: "site",
      sourceRef: `test-${randomUUID()}`,
      service: input.service === undefined ? "canape" : input.service,
      status: input.status ?? "nouveau",
      receivedAt: input.receivedAt ?? new Date(SLOT_AT.getTime() - 2 * HOUR),
      complementReceivedAt: input.complementReceivedAt ?? null,
    })
    .returning({ id: leads.id });
  return lead.id;
}

async function addEvent(leadId: string, type: string, createdAt: Date): Promise<void> {
  await t.db.insert(leadEvents).values({ leadId, type, actorType: "agent", actorId: "collecte", createdAt });
}

function deps(now: Date, email: FakeEmailProvider = createFakeEmailProvider(), emailConfigured = true): RecapDeps & { email: FakeEmailProvider } {
  return { db: t.db, email, appUrl: APP_URL, now: () => now, emailConfigured };
}

async function recapMessages() {
  return t.db.select().from(messages).orderBy(messages.idempotencyKey);
}

// ---------------------------------------------------------------------------
// Contenu
// ---------------------------------------------------------------------------

describe("contenu du récapitulatif", () => {
  const period = { from: new Date(SLOT_AT.getTime() - 24 * HOUR), to: SLOT_AT, now: SLOT_AT };

  it("nouvelles demandes de la période seulement (début inclus, fin exclue), prénom filtré", async () => {
    const first = await addLead({ firstName: "Léa", receivedAt: period.from });
    await addLead({ firstName: "Avant", receivedAt: new Date(period.from.getTime() - 1) });
    await addLead({ firstName: "Après", receivedAt: period.to });
    const odd = await addLead({ firstName: "06 12 34 56 78", receivedAt: new Date(period.from.getTime() + HOUR) });

    const data = await collectMorningRecap(t.db, period);
    expect(data.newLeads.total).toBe(2);
    expect(data.newLeads.items.map((l) => [l.id, l.firstName])).toEqual([
      [first, "Léa"],
      [odd, null],
    ]);
  });

  it("liste bornée, total exact", async () => {
    for (let i = 0; i < RECAP_LIST_LIMIT + 2; i += 1) await addLead({ receivedAt: new Date(period.from.getTime() + i * 60_000) });
    const data = await collectMorningRecap(t.db, period);
    expect(data.newLeads.total).toBe(RECAP_LIST_LIMIT + 2);
    expect(data.newLeads.items).toHaveLength(RECAP_LIST_LIMIT);
  });

  it("à appeler : relais de l'agent 1, sauf demande close ou déjà appelée", async () => {
    const human = await addLead({ firstName: "Hugo", status: "nouveau" });
    await addEvent(human, "intervention_humaine_requise", new Date(SLOT_AT.getTime() - 5 * HOUR));
    const incomplete = await addLead({ firstName: "Inès", status: "a_completer", complementReceivedAt: new Date(SLOT_AT.getTime() - 9 * HOUR) });
    await addEvent(incomplete, "complement_incomplet", new Date(SLOT_AT.getTime() - 8 * HOUR));
    const called = await addLead({ firstName: "Paul", status: "nouveau" });
    await addEvent(called, "complement_impossible", new Date(SLOT_AT.getTime() - 6 * HOUR));
    await addEvent(called, "note_appel", new Date(SLOT_AT.getTime() - 4 * HOUR));
    const closed = await addLead({ firstName: "Zoé", status: "qualifie" });
    await addEvent(closed, "alerte_non_traite", new Date(SLOT_AT.getTime() - 3 * HOUR));
    // Rappelé AVANT un nouveau signalement : reste à appeler.
    const again = await addLead({ firstName: "Marc", status: "nouveau" });
    await addEvent(again, "note_appel", new Date(SLOT_AT.getTime() - 10 * HOUR));
    await addEvent(again, "alerte_non_traite", new Date(SLOT_AT.getTime() - 2 * HOUR));

    const data = await collectMorningRecap(t.db, period);
    expect(data.toCall.total).toBe(3);
    expect(data.toCall.items.map((l) => [l.firstName, l.reason])).toEqual([
      ["Inès", "complement_incomplet"],
      ["Hugo", "intervention_humaine_requise"],
      ["Marc", "alerte_non_traite"],
    ]);
  });

  it("relance sans réponse : à appeler 24 h après la relance, pas avant, pas si le client a répondu", async () => {
    const silent = await addLead({ firstName: "Nora", status: "a_completer" });
    await addEvent(silent, "complement_relance", new Date(SLOT_AT.getTime() - 25 * HOUR));
    const recent = await addLead({ firstName: "Omar", status: "a_completer" });
    await addEvent(recent, "complement_relance", new Date(SLOT_AT.getTime() - 23 * HOUR));
    const answered = await addLead({ firstName: "Rose", status: "a_completer", complementReceivedAt: new Date(SLOT_AT.getTime() - 2 * HOUR) });
    await addEvent(answered, "complement_relance", new Date(SLOT_AT.getTime() - 30 * HOUR));

    const data = await collectMorningRecap(t.db, period);
    expect(data.toCall.items.map((l) => [l.firstName, l.reason])).toEqual([["Nora", "complement_relance"]]);
  });

  it("erreurs des agents de la période, validations en attente, coût du mois, simulation", async () => {
    const inPeriod = new Date(SLOT_AT.getTime() - HOUR);
    await t.db.insert(agentRuns).values([
      { agent: "collecte", step: "extraction", status: "erreur", createdAt: inPeriod },
      { agent: "collecte", step: "extraction", status: "sortie_invalide", createdAt: inPeriod, costMicroEur: 1_500 },
      { agent: "collecte", step: "extraction", status: "bloque", createdAt: inPeriod },
      { agent: "collecte", step: "extraction", status: "erreur", createdAt: new Date(period.from.getTime() - 1) },
    ]);
    await t.db.insert(approvals).values([
      { type: "message", objectType: "message", objectId: randomUUID(), summary: "a", proposedBy: "collecte" },
      { type: "message", objectType: "message", objectId: randomUUID(), summary: "b", proposedBy: "collecte", status: "valide" },
    ]);

    const data = await collectMorningRecap(t.db, period);
    expect(data.agentErrors).toEqual({ total: 2, byAgent: [{ agent: "collecte", label: expect.any(String), count: 2 }] });
    expect(data.pendingApprovals).toBe(1);
    expect(data.aiBudget).toEqual({ spentMicroEur: 1_500, capMicroEur: 50_000_000 });
    expect(data.simulation).toBe(true);
  });
});

describe("mise en forme", () => {
  const slot = recapSlotOn({ year: 2026, month: 12, day: 4 }, PARIS);
  const empty: MorningRecapData = {
    pendingApprovals: 0,
    newLeads: { total: 0, items: [] },
    toCall: { total: 0, items: [] },
    agentErrors: { total: 0, byAgent: [] },
    aiBudget: { spentMicroEur: 0, capMicroEur: 50_000_000 },
    simulation: false,
  };
  const opts = { companyName: "Nettoyage <Test> & Fils", appUrl: `${APP_URL}/`, slot, prefs: PARIS };

  it("journée vide : « rien à signaler », dates en français dans le fuseau", () => {
    const email = buildMorningRecapEmail(empty, opts);
    expect(email.subject).toBe("Récapitulatif du vendredi 4 décembre : rien à signaler");
    expect(email.text).toContain("Du jeudi 3 décembre à 07:30 au vendredi 4 décembre à 07:30.");
    expect(email.text).toContain("Aucune nouvelle demande sur la période.");
    expect(email.html).toContain("Nettoyage &lt;Test&gt; &amp; Fils");
    expect(email.html).not.toContain("<Test>");
  });

  it("objet et liens : comptes, [SIMULATION], liens absolus vers chaque demande", () => {
    const id = randomUUID();
    const email = buildMorningRecapEmail(
      {
        ...empty,
        simulation: true,
        pendingApprovals: 2,
        newLeads: { total: 1, items: [{ id, firstName: "Léa", service: "canape", status: "qualifie", source: "site" }] },
        toCall: { total: 1, items: [{ id, firstName: null, service: "inconnu", status: "nouveau", reason: "complement_impossible" }] },
        agentErrors: { total: 1, byAgent: [{ agent: "collecte", label: "Agent 1", count: 1 }] },
      },
      opts,
    );
    expect(email.subject).toBe("[SIMULATION] Récapitulatif du vendredi 4 décembre : 1 nouvelle demande, 2 à valider, 1 à appeler, 1 erreur");
    expect(email.text).toContain(`${APP_URL}/leads/${id}`);
    expect(email.text).toContain(`${APP_URL}/a-valider`);
    expect(email.text).toContain("Sans prénom · Autre service · Complément impossible par message");
    expect(email.html).toContain(`href="${APP_URL}/reglages?onglet=notifications"`);
    expect(email.summary).not.toContain("Léa");
    expect(email.summary).not.toContain("http");
  });
});

// ---------------------------------------------------------------------------
// Envoi
// ---------------------------------------------------------------------------

describe("envoi", () => {
  it("désactivé, pas l'heure, email non configuré : rien n'est envoyé ni écrit", async () => {
    await setSetting(t.db, "notifications", { ...SETTINGS_DEFAULTS.notifications, telegramActif: true, emailRecapActif: false }, null);
    expect(await runMorningRecap(deps(SLOT_AT))).toEqual({ status: "desactive" });
    await setSetting(t.db, "notifications", { ...SETTINGS_DEFAULTS.notifications, telegramActif: true, emailRecapActif: true }, null);
    expect(await runMorningRecap(deps(new Date(SLOT_AT.getTime() - 60_000)))).toEqual({ status: "pas_l_heure" });
    const d = deps(SLOT_AT, createFakeEmailProvider(), false);
    expect(await runMorningRecap(d)).toEqual({ status: "email_non_configure", date: "2026-12-04" });
    expect(d.email.calls).toBe(0);
    expect(await recapMessages()).toHaveLength(0);
  });

  it("une fois par jour à chaque propriétaire actif ; sans coordonnée de client", async () => {
    await addLead({ firstName: "Claire" });
    const d = deps(new Date(SLOT_AT.getTime() + 5 * 60_000));
    expect(await runMorningRecap(d)).toEqual({ status: "traite", date: "2026-12-04", envoyes: 2, dejaEnvoyes: 0, echecs: 0, ignores: 0 });
    expect(d.email.sent.map((m) => m.to).sort()).toEqual(["associe@exemple.fr", "patron@exemple.fr"]);
    const sent = d.email.sent[0];
    expect(sent.subject).toContain("[SIMULATION]");
    expect(sent.text).toContain("Claire");
    for (const secret of ["Durandel", "claire.durandel", "06 39 98", "Lilas"]) expect(sent.text).not.toContain(secret);
    expect(sent.idempotencyKey).toMatch(/^recap-matin-2026-12-04-.+-1$/);

    const rows = await recapMessages();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.status === "envoye" && r.sentBy === "recap_matin" && r.leadId === null && r.contactId === null)).toBe(true);
    expect(rows.every((r) => !r.content.includes("Claire"))).toBe(true);

    // Passage suivant (15 minutes plus tard) : rien ne repart.
    const later = deps(new Date(SLOT_AT.getTime() + 20 * 60_000), d.email);
    expect(await runMorningRecap(later)).toMatchObject({ status: "traite", envoyes: 0, dejaEnvoyes: 2 });
    expect(d.email.sent).toHaveLength(2);
  });

  it("échec du fournisseur : réessayé au passage suivant avec une nouvelle clé, borné", async () => {
    await t.db.update(users).set({ active: false }).where(eq(users.id, secondOwnerId));
    try {
      const email = createFakeEmailProvider();
      email.failNext(1, new Error("Resend : panne patron@exemple.fr"));
      expect(await runMorningRecap(deps(SLOT_AT, email))).toMatchObject({ envoyes: 0, echecs: 1 });
      const [failed] = await recapMessages();
      expect(failed.status).toBe("echec");
      expect(failed.statusDetail).not.toContain("patron@exemple.fr");

      expect(await runMorningRecap(deps(new Date(SLOT_AT.getTime() + 15 * 60_000), email))).toMatchObject({ envoyes: 1, echecs: 0 });
      expect(email.sent[0].idempotencyKey).toBe(`${recapIdempotencyKey("2026-12-04", ownerId)}-2`);

      // Essais épuisés : plus aucun appel.
      await t.db.update(messages).set({ status: "echec", attempts: RECAP_MAX_ATTEMPTS });
      const calls = email.calls;
      expect(await runMorningRecap(deps(new Date(SLOT_AT.getTime() + 30 * 60_000), email))).toMatchObject({ envoyes: 0, ignores: 1 });
      expect(email.calls).toBe(calls);
    } finally {
      await t.db.update(users).set({ active: true }).where(eq(users.id, secondOwnerId));
    }
  });

  it("envoi resté « en file » (processus interrompu) : repris après le bail seulement", async () => {
    const key = recapIdempotencyKey("2026-12-04", ownerId);
    await t.db.insert(messages).values({
      direction: "sortant",
      channel: "email",
      content: "x",
      status: "en_file",
      idempotencyKey: key,
      sentBy: "recap_matin",
      attempts: 1,
      updatedAt: SLOT_AT,
    });
    const email = createFakeEmailProvider();
    expect(await runMorningRecap(deps(new Date(SLOT_AT.getTime() + 60_000), email))).toMatchObject({ envoyes: 1, ignores: 1 });
    expect(email.sent.map((m) => m.to)).toEqual(["associe@exemple.fr"]);
    expect(await runMorningRecap(deps(new Date(SLOT_AT.getTime() + 15 * 60_000), email))).toMatchObject({ envoyes: 1, dejaEnvoyes: 1 });
    expect(email.sent.at(-1)?.idempotencyKey).toBe(`${key}-2`);
  });

  it("aperçu : rien n'est envoyé ni écrit ; dernier envoi résumé", async () => {
    expect(await lastRecapStatus(t.db)).toBeNull();
    const preview = await previewMorningRecap(t.db, APP_URL, new Date(SLOT_AT.getTime() - 60_000));
    expect(preview.html).toContain("Aperçu");
    expect(preview.subject).toContain("jeudi 3 décembre");
    expect(await recapMessages()).toHaveLength(0);

    const email = createFakeEmailProvider();
    email.failNext(1);
    await runMorningRecap(deps(SLOT_AT, email));
    expect(await lastRecapStatus(t.db)).toMatchObject({ date: "2026-12-04", sent: 1, failed: 1 });
  });
});

describe("fonction Inngest", () => {
  it("une seule étape, sortie sans donnée personnelle ; fonction servie par /api/inngest", async () => {
    const ran: string[] = [];
    const step: StepTools = {
      async run(id, fn) {
        ran.push(id);
        return fn();
      },
      async sleepUntil() {},
      async sendEvent() {},
    };
    await addLead({ firstName: "Claire" });
    const result = await handleMorningRecap({ step, deps: deps(SLOT_AT) });
    expect(ran).toEqual(["recap-matin"]);
    expect(JSON.stringify(result)).not.toMatch(/Claire|@/);
    expect(functions.map((f) => (f.opts as { id: string }).id)).toContain(RECAP_FUNCTION_ID);
  });
});
