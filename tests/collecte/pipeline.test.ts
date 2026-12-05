/**
 * Comportements de l'agent 1 autour de l'enchaînement : idempotence, consentement, file de
 * validation, simulation, coupe-circuit, relance unique, plage horaire des SMS, complément reçu,
 * demandes confiées à un humain, échecs et filet de sécurité. PGlite + faux clients.
 */
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APIError } from "@anthropic-ai/sdk";
import { NonRetriableError } from "inngest";
import { z } from "zod";
import {
  alertUnprocessedLeads,
  decideAndApplyStep,
  findLeadsToReprocess,
  ingestMetaLead,
  isNonRetriable,
  processLead,
  recordProcessingFailure,
  reevaluateAfterComplement,
  sendComplementReminder,
} from "@/agents/collecte";
import { agentRuns, approvals, contacts, leadEvents, leads, users } from "@/db/schema";
import type { Db } from "@/db/types";
import { changeLeadStatus, LeadNotFoundError, updateLeadDetails, type IncomingLead } from "@/lib/crm";
import { __resetEnvForTests } from "@/lib/env";
import { GeocodingError } from "@/lib/geo";
import { createFakeMetaGraphClient, MetaGraphError, MetaPermissionError, type MetaLead } from "@/lib/meta";
import { getSetting, setSetting } from "@/lib/settings";
import { COLLECTE_CASES, ext, type CollecteCase } from "./cases";
import {
  COLLECTE_TEST_ENV,
  COMPANY_NAME,
  createCollecteHarness,
  ingest,
  leadMessages,
  loadLeadRow,
  type CollecteHarness,
  type HarnessOptions,
} from "./harness";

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
  vi.unstubAllEnvs();
  __resetEnvForTests();
});

function getCase(id: string): CollecteCase {
  const c = COLLECTE_CASES.find((x) => x.id === id);
  if (!c) throw new Error(`Cas inconnu : ${id}`);
  return c;
}

/** Contact joignable par mobile seulement (pas d'email de repli quand les SMS sont fermés). */
function mobileOnly(id: string): Partial<IncomingLead> {
  const c = getCase(id);
  const answers = { ...c.incoming.answers };
  delete answers.email;
  return { contact: { ...c.incoming.contact, email: null }, answers };
}

/** Enregistre le cas (éventuellement modifié) et le traite avec l'extraction prévue. */
async function runCase(id: string, patch: Partial<IncomingLead> = {}) {
  const c = getCase(id);
  h.llm.reply(JSON.stringify(c.extraction));
  const leadId = await ingest(h, { ...c.incoming, ...patch });
  const result = await processLead(h.deps, leadId);
  return { leadId, result };
}

async function eventsOf(db: Db, leadId: string, type?: string) {
  const rows = await db.select().from(leadEvents).where(eq(leadEvents.leadId, leadId));
  return type ? rows.filter((e) => e.type === type) : rows;
}

async function ownerId(db: Db): Promise<string> {
  const [owner] = await db.select({ id: users.id }).from(users).limit(1);
  return owner.id;
}

const HOUR = 3_600_000;

// ---------------------------------------------------------------------------

describe("idempotence", () => {
  const metaLead: MetaLead = {
    id: "100000000000777",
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

  it("le même lead Meta reçu deux fois donne une seule demande et un seul jeu de messages", async () => {
    await setup();
    const graph = createFakeMetaGraphClient({ [metaLead.id]: metaLead });
    const ingestDeps = { db: h.db, graph, now: h.clock.now };

    const first = await ingestMetaLead(ingestDeps, { leadgenId: metaLead.id, pageId: "111", formId: "222" });
    const second = await ingestMetaLead(ingestDeps, { leadgenId: metaLead.id, pageId: "111", formId: "222" });
    expect(first.created).toBe(true);
    expect(second).toEqual({ leadId: first.leadId, created: false });
    expect(graph.calls).toEqual([metaLead.id]);
    expect(await h.db.select().from(leads)).toHaveLength(1);

    h.llm.reply(JSON.stringify(getCase("C13").extraction));
    expect(await processLead(h.deps, first.leadId)).toEqual({ outcome: "qualifie" });
    const eventsAfterFirst = await eventsOf(h.db, first.leadId);
    const telegramAfterFirst = h.telegram.sent.length;

    expect(await processLead(h.deps, first.leadId)).toEqual({ outcome: "qualifie" });
    expect(h.llm.calls).toHaveLength(1);
    expect(await leadMessages(h.db, first.leadId)).toHaveLength(1);
    expect(h.sms.sent.length + h.email.sent.length).toBe(1);
    expect(h.emitted.filter((e) => e.type === "lead_qualifie")).toHaveLength(1);
    expect(await eventsOf(h.db, first.leadId)).toHaveLength(eventsAfterFirst.length);
    expect(h.telegram.sent).toHaveLength(telegramAfterFirst);
  });

  it("même personne par Meta puis par le site : la seconde demande est rejetée « doublon »", async () => {
    await setup();
    const { leadId: firstId } = await runCase("C13");
    const site: IncomingLead = {
      ...getCase("C13").incoming,
      source: "site",
      sourceRef: "site-doublon-1",
      contact: { ...getCase("C13").incoming.contact, fullName: null, firstName: "Léa", lastName: "Bernard" },
    };
    h.llm.reply(JSON.stringify(getCase("C13").extraction));
    const secondId = await ingest(h, site);
    expect((await loadLeadRow(h.db, secondId)).duplicateOfLeadId).toBe(firstId);

    expect(await processLead(h.deps, secondId)).toEqual({ outcome: "rejete", reason: "doublon" });
    expect((await loadLeadRow(h.db, secondId)).rejectionReason).toBe("doublon");
    expect(await leadMessages(h.db, secondId)).toHaveLength(0);
    const onOriginal = await eventsOf(h.db, firstId, "demande_en_double");
    expect(onOriginal).toHaveLength(1);
    expect(onOriginal[0].data).toMatchObject({ nouvelleDemandeId: secondId, source: "site" });
    expect(h.telegram.sent.some((m) => m.text.includes("Doublon possible"))).toBe(true);
  });

  it("formulaire Meta à case obligatoire : le consentement est enregistré avec le texte exact", async () => {
    await setup();
    const collecte = await getSetting(h.db, "collecte");
    await setSetting(h.db, "collecte", { ...collecte, formulairesMetaConsentementObligatoire: ["222"] }, null);
    const withoutAnswer: MetaLead = { ...metaLead, id: "100000000000778", custom_disclaimer_responses: undefined };
    const graph = createFakeMetaGraphClient({ [withoutAnswer.id]: withoutAnswer });

    const { leadId } = await ingestMetaLead({ db: h.db, graph, now: h.clock.now }, { leadgenId: withoutAnswer.id });
    const lead = await loadLeadRow(h.db, leadId);
    const [contact] = await h.db.select().from(contacts).where(eq(contacts.id, lead.contactId));
    expect(contact.consentText).toBe(
      `J'accepte d'être recontacté par ${COMPANY_NAME} par téléphone, SMS ou email au sujet de ma demande`,
    );
    expect(contact.consentChannel).toBe("meta_form");
  });

  it("formulaire Meta ordinaire sans réponse à la case : aucun consentement inventé", async () => {
    await setup();
    const withoutAnswer: MetaLead = { ...metaLead, id: "100000000000779", custom_disclaimer_responses: undefined };
    const graph = createFakeMetaGraphClient({ [withoutAnswer.id]: withoutAnswer });
    const { leadId } = await ingestMetaLead({ db: h.db, graph, now: h.clock.now }, { leadgenId: withoutAnswer.id });
    const lead = await loadLeadRow(h.db, leadId);
    const [contact] = await h.db.select().from(contacts).where(eq(contacts.id, lead.contactId));
    expect(contact.consentAt).toBeNull();
  });
});

describe("garde-fous d'envoi", () => {
  it("modèles non approuvés : validation créée, rien n'est envoyé, l'équipe est prévenue", async () => {
    await setup({ approveTemplates: false });
    const { leadId, result } = await runCase("C13");
    expect(result).toEqual({ outcome: "qualifie" });

    const [message] = await leadMessages(h.db, leadId);
    expect(message.status).toBe("en_attente_validation");
    expect(await h.db.select().from(approvals).where(eq(approvals.leadId, leadId))).toHaveLength(1);
    expect(h.sms.sent).toHaveLength(0);
    expect(h.email.sent).toHaveLength(0);
    expect(h.telegram.sent.some((m) => m.text.includes("Validation requise") && m.text.includes("/a-valider"))).toBe(
      true,
    );
  });

  it("simulation globale : messages « simulés », rien ne part, Telegram préfixé", async () => {
    await setup({ simulation: true });
    const { leadId } = await runCase("C09");
    const [message] = await leadMessages(h.db, leadId);
    expect(message.status).toBe("simule");
    expect(h.sms.sent).toHaveLength(0);
    expect(h.email.sent).toHaveLength(0);
    expect(h.emitted.map((e) => e.type)).toContain("complement_demande");
  });

  it("agent arrêté : aucun appel IA, la demande reste « nouveau », un humain est prévenu une fois", async () => {
    await setup();
    const agents = await getSetting(h.db, "agents");
    await setSetting(
      h.db,
      "agents",
      { ...agents, agents: { ...agents.agents, collecte: { ...agents.agents.collecte, actif: false } } },
      null,
    );
    const { leadId, result } = await runCase("C13");
    expect(result).toEqual({ outcome: "inchange", reason: "agent_arrete" });
    expect(h.llm.calls).toHaveLength(0);
    expect((await loadLeadRow(h.db, leadId)).status).toBe("nouveau");
    expect(await eventsOf(h.db, leadId, "agent_bloque")).toHaveLength(1);
    expect(h.telegram.sent.filter((m) => m.text.includes("Lead non traité"))).toHaveLength(1);

    await processLead(h.deps, leadId);
    expect(h.telegram.sent.filter((m) => m.text.includes("Lead non traité"))).toHaveLength(1);
  });

  it("consentement absent : l'accusé est bloqué et l'historique dit pourquoi", async () => {
    await setup();
    const { leadId, result } = await runCase("C13", { consent: null });
    expect(result).toEqual({ outcome: "qualifie" });
    const [message] = await leadMessages(h.db, leadId);
    expect(message).toMatchObject({ status: "bloque", statusDetail: "consentement_absent" });
    expect(h.sms.sent).toHaveLength(0);
    const blocked = await eventsOf(h.db, leadId, "message_bloque");
    expect(blocked[0].data).toMatchObject({ modele: "accuse_reception", motif: "consentement_absent" });
  });

  it("consentement absent sur une demande incomplète : il faut appeler, l'équipe est prévenue", async () => {
    await setup();
    const { leadId, result } = await runCase("C09", { consent: null });
    expect(result).toEqual({ outcome: "a_completer", reason: "message_bloque:consentement_absent" });
    expect(await eventsOf(h.db, leadId, "complement_impossible")).toHaveLength(1);
    expect(h.telegram.sent.some((m) => m.text.includes("Lead à compléter"))).toBe(true);
    expect(h.emitted.some((e) => e.type === "complement_demande")).toBe(false);
    expect((await loadLeadRow(h.db, leadId)).complementRequestedAt).toBeNull();
  });

  it("aucun canal (ni email ni mobile) : complément impossible, un humain doit appeler", async () => {
    await setup();
    const c = getCase("C09");
    const { leadId, result } = await runCase("C09", {
      contact: { ...c.incoming.contact, email: null, phone: "01 64 00 00 09" },
      answers: { ...c.incoming.answers, email: "", phone_number: "01 64 00 00 09" },
    });
    expect(result).toEqual({ outcome: "a_completer", reason: "aucun_canal" });
    expect(await leadMessages(h.db, leadId)).toHaveLength(0);
    const [event] = await eventsOf(h.db, leadId, "complement_impossible");
    expect(event.data).toMatchObject({ motif: "aucun_canal", champsManquants: ["surface_m2"] });
  });
});

describe("relance unique du complément", () => {
  it("part une seule fois, après le délai réglé", async () => {
    await setup();
    const { leadId } = await runCase("C09");

    const early = await sendComplementReminder(h.deps, leadId);
    expect(early).toMatchObject({ sent: false, reason: "trop_tot" });
    const [complement] = await leadMessages(h.db, leadId);
    expect(early.deferredUntil).toBe(new Date(complement.sentAt!.getTime() + 24 * HOUR).toISOString());

    h.clock.advance(24 * HOUR + 60_000);
    expect(await sendComplementReminder(h.deps, leadId)).toEqual({ sent: true });
    expect(await sendComplementReminder(h.deps, leadId)).toEqual({ sent: false, reason: "deja_relance" });

    const sent = await leadMessages(h.db, leadId);
    expect(sent.map((m) => m.templateKey).sort()).toEqual(["complement_infos", "relance_complement"]);
    expect((await loadLeadRow(h.db, leadId)).complementReminderAt).not.toBeNull();
  });

  it("ne part pas si le statut a changé ou si le complément est arrivé", async () => {
    await setup();
    const { leadId: changed } = await runCase("C09");
    await changeLeadStatus(h.db, { leadId: changed, to: "qualifie", actorType: "humain", actorId: await ownerId(h.db) });
    const { leadId: completed } = await runCase("C10");
    await h.db.update(leads).set({ complementReceivedAt: h.clock.now() }).where(eq(leads.id, completed));

    h.clock.advance(25 * HOUR);
    expect(await sendComplementReminder(h.deps, changed)).toEqual({ sent: false, reason: "statut_qualifie" });
    expect(await sendComplementReminder(h.deps, completed)).toEqual({ sent: false, reason: "complement_recu" });
    expect(await leadMessages(h.db, changed)).toHaveLength(1);
  });

  it("respecte la plage horaire des SMS (pas d'exception « réponse à chaud »)", async () => {
    await setup();
    const collecte = await getSetting(h.db, "collecte");
    await setSetting(h.db, "collecte", { ...collecte, delaiRelanceComplementHeures: 20 }, null);
    const { leadId } = await runCase("C09", mobileOnly("C09"));
    // Complément parti lundi à 11 h ; relance due mardi à 7 h (Paris), SMS interdits avant 8 h 30.
    h.clock.set(new Date("2026-11-10T06:00:00Z"));
    const result = await sendComplementReminder(h.deps, leadId);
    expect(result).toEqual({ sent: false, reason: "plage_horaire", deferredUntil: "2026-11-10T07:30:00.000Z" });
    h.clock.set(new Date("2026-11-10T07:31:00Z"));
    expect(await sendComplementReminder(h.deps, leadId)).toEqual({ sent: true });
  });
});

describe("plage horaire de la première réponse", () => {
  const lateReceived = new Date("2026-11-09T21:50:00Z"); // 22 h 50 à Paris

  it("réponse à chaud (moins de 15 minutes) : le SMS part même la nuit", async () => {
    await setup({ now: new Date("2026-11-09T21:52:00Z") });
    const { result } = await runCase("C13", { ...mobileOnly("C13"), receivedAt: lateReceived, sourceRef: "nuit-1" });
    expect(result).toEqual({ outcome: "qualifie" });
    expect(h.sms.sent).toHaveLength(1);
  });

  it("réponse tardive la nuit : différée au matin, puis envoyée une seule fois", async () => {
    await setup({ now: new Date("2026-11-09T22:20:00Z") });
    const { leadId, result } = await runCase("C13", { ...mobileOnly("C13"), receivedAt: lateReceived, sourceRef: "nuit-2" });
    expect(result).toEqual({ outcome: "qualifie", deferredUntil: "2026-11-10T07:30:00.000Z" });
    expect(h.sms.sent).toHaveLength(0);
    expect(await eventsOf(h.db, leadId, "envoi_differe")).toHaveLength(1);
    // L'équipe est prévenue sans attendre, et l'agent 2 est déclenché.
    expect(h.emitted.map((e) => e.type)).toEqual(["lead_qualifie"]);

    // Rappel trop tôt : rien ne part, pas de second événement.
    expect(await decideAndApplyStep(h.deps, leadId)).toEqual({
      outcome: "qualifie",
      deferredUntil: "2026-11-10T07:30:00.000Z",
    });
    expect(await eventsOf(h.db, leadId, "envoi_differe")).toHaveLength(1);

    h.clock.set(new Date("2026-11-10T07:31:00Z"));
    expect(await decideAndApplyStep(h.deps, leadId)).toEqual({ outcome: "qualifie" });
    expect(await decideAndApplyStep(h.deps, leadId)).toEqual({ outcome: "qualifie" });
    expect(h.sms.sent).toHaveLength(1);
    expect(h.emitted.map((e) => e.type)).toEqual(["lead_qualifie"]);
  });
});

describe("plage horaire : repli sur l'email", () => {
  it("SMS fermé mais email connu : la réponse tardive part tout de suite par email", async () => {
    await setup({ now: new Date("2026-11-09T22:20:00Z") });
    const { result } = await runCase("C13", { receivedAt: new Date("2026-11-09T21:50:00Z"), sourceRef: "nuit-3" });
    expect(result).toEqual({ outcome: "qualifie" });
    expect(h.sms.sent).toHaveLength(0);
    expect(h.email.sent).toHaveLength(1);
  });
});

describe("complément reçu", () => {
  async function completeWith(leadId: string, patch: Parameters<typeof updateLeadDetails>[2]) {
    // Le mini-formulaire écrit au nom du système (réponse du client).
    await updateLeadDetails(h.db, leadId, patch, { actorType: "systeme" });
    await h.db.update(leads).set({ complementReceivedAt: h.clock.now() }).where(eq(leads.id, leadId));
  }

  it("fiche complète : qualifiée sans nouvel appel IA, accusé envoyé", async () => {
    await setup();
    const { leadId } = await runCase("C09");
    await completeWith(leadId, { surfaceM2: 52 });

    expect(await reevaluateAfterComplement(h.deps, leadId)).toEqual({ outcome: "qualifie" });
    expect(h.llm.calls).toHaveLength(1);
    const lead = await loadLeadRow(h.db, leadId);
    expect(lead).toMatchObject({ status: "qualifie", missingFields: [] });
    expect((await leadMessages(h.db, leadId)).map((m) => m.templateKey).sort()).toEqual([
      "accuse_reception",
      "complement_infos",
    ]);
    expect(h.emitted.map((e) => e.type)).toEqual(["complement_demande", "lead_qualifie"]);

    // Rejeu de l'événement : rien de plus.
    expect(await reevaluateAfterComplement(h.deps, leadId)).toEqual({ outcome: "inchange", reason: "statut_qualifie" });
  });

  it("encore incomplète : reste « à compléter », pas de second message, l'équipe est prévenue", async () => {
    await setup();
    const { leadId } = await runCase("C10");
    await completeWith(leadId, { desiredDateText: "la semaine prochaine" });

    expect(await reevaluateAfterComplement(h.deps, leadId)).toEqual({
      outcome: "a_completer",
      reason: "complement_incomplet",
    });
    expect(await leadMessages(h.db, leadId)).toHaveLength(1);
    expect(await eventsOf(h.db, leadId, "complement_incomplet")).toHaveLength(1);
    expect(h.telegram.sent.filter((m) => m.text.includes("Lead à compléter"))).toHaveLength(1);

    await reevaluateAfterComplement(h.deps, leadId);
    expect(await eventsOf(h.db, leadId, "complement_incomplet")).toHaveLength(1);
    expect(h.telegram.sent.filter((m) => m.text.includes("Lead à compléter"))).toHaveLength(1);
  });

  it("lieu donné dans le complément et hors zone : nouveau géocodage puis refus poli", async () => {
    await setup();
    const { leadId } = await runCase("C12");
    await completeWith(leadId, { postcode: "77100", city: "Meaux" });

    expect(await reevaluateAfterComplement(h.deps, leadId)).toEqual({ outcome: "rejete", reason: "hors_zone" });
    const lead = await loadLeadRow(h.db, leadId);
    expect(lead).toMatchObject({ status: "rejete", rejectionReason: "hors_zone", citycode: "77284" });
    expect((await leadMessages(h.db, leadId)).map((m) => m.templateKey).sort()).toEqual([
      "complement_infos",
      "refus_hors_zone",
    ]);
  });
});

describe("demandes confiées à un humain", () => {
  it("intention « autre » : reste « nouveau », aucune réponse automatique, l'équipe est prévenue", async () => {
    await setup();
    const c = getCase("C13");
    h.llm.reply(JSON.stringify(ext({ intention: "autre", resume: "Question sur une facture déjà reçue." })));
    const leadId = await ingest(h, {
      ...c.incoming,
      sourceRef: "autre-1",
      known: {},
      message: "Bonjour, j'ai une question sur ma facture de la semaine dernière.",
    });
    expect(await processLead(h.deps, leadId)).toEqual({ outcome: "humain", reason: "intention_autre" });
    expect((await loadLeadRow(h.db, leadId)).status).toBe("nouveau");
    expect(await leadMessages(h.db, leadId)).toHaveLength(0);
    expect(await eventsOf(h.db, leadId, "intervention_humaine_requise")).toHaveLength(1);
    expect(h.telegram.sent.some((m) => m.text.includes("Demande à traiter par une personne"))).toBe(true);
  });

  it("statut posé par une personne : l'agent n'y touche pas", async () => {
    await setup();
    const c = getCase("C13");
    const leadId = await ingest(h, c.incoming);
    await changeLeadStatus(h.db, { leadId, to: "qualifie", actorType: "humain", actorId: await ownerId(h.db) });
    expect(await processLead(h.deps, leadId)).toEqual({ outcome: "inchange", reason: "statut_qualifie" });
    expect(h.llm.calls).toHaveLength(0);
    expect(await leadMessages(h.db, leadId)).toHaveLength(0);
  });
});

describe("échecs", () => {
  it("recordProcessingFailure : ligne rouge, historique et équipe prévenue", async () => {
    await setup();
    const leadId = await ingest(h, getCase("C13").incoming);
    await recordProcessingFailure(h.deps, leadId, new Error("panne inattendue"));

    const [run] = await h.db.select().from(agentRuns).where(eq(agentRuns.leadId, leadId));
    expect(run).toMatchObject({ agent: "collecte", step: "traitement", status: "erreur" });
    expect(run.error).toContain("panne inattendue");
    const [event] = await eventsOf(h.db, leadId, "erreur_traitement");
    expect(event.data).toMatchObject({ runId: run.id, erreur: "Error" });
    expect(h.telegram.sent.some((m) => m.text.includes("Erreur d'un agent") && m.text.includes(`/leads/${leadId}`))).toBe(
      true,
    );
  });

  it("recordProcessingFailure sans demande : lien vers l'écran Agents, ne lève jamais", async () => {
    await setup();
    await recordProcessingFailure(h.deps, null, "inconnue");
    await recordProcessingFailure(h.deps, "pas-un-uuid", new Error("x"));
    expect(h.telegram.sent.every((m) => m.text.includes("/agents"))).toBe(true);
    const runs = await h.db.select().from(agentRuns).where(and(eq(agentRuns.status, "erreur")));
    expect(runs).toHaveLength(2);
  });

  it("isNonRetriable distingue les erreurs définitives", () => {
    const apiError = (status: number) => new APIError(status, { message: "x" }, "x", new Headers());
    expect(isNonRetriable(new MetaPermissionError("accès refusé", { httpStatus: 403, code: 200, subcode: null, fbtraceId: null }))).toBe(true);
    expect(isNonRetriable(new NonRetriableError("stop"))).toBe(true);
    expect(isNonRetriable(new LeadNotFoundError("x"))).toBe(true);
    expect(isNonRetriable(z.string().safeParse(1).error)).toBe(true);
    expect(isNonRetriable(apiError(400))).toBe(true);
    expect(isNonRetriable(apiError(401))).toBe(true);
    expect(isNonRetriable(apiError(429))).toBe(false);
    expect(isNonRetriable(apiError(529))).toBe(false);
    expect(isNonRetriable(new GeocodingError("indisponible"))).toBe(false);
    expect(isNonRetriable(new MetaGraphError("délai", { httpStatus: 500, code: null, subcode: null, fbtraceId: null }))).toBe(false);
    expect(isNonRetriable(new Error("connexion perdue"))).toBe(false);
  });
});

describe("filet de sécurité", () => {
  it("renvoie une seule fois une demande restée « nouveau » sans traitement", async () => {
    await setup();
    const leadId = await ingest(h, getCase("C13").incoming); // reçue 2 min avant « maintenant »
    expect(await findLeadsToReprocess({ db: h.db, now: h.clock.now }, 10)).toEqual([]);

    h.clock.advance(15 * 60_000);
    expect(await findLeadsToReprocess({ db: h.db, now: h.clock.now }, 10)).toEqual([leadId]);
    expect(await findLeadsToReprocess({ db: h.db, now: h.clock.now }, 10)).toEqual([]);
    expect(await eventsOf(h.db, leadId, "retraitement")).toHaveLength(1);
  });

  it("ne renvoie rien tant que l'agent est arrêté, ni une demande déjà extraite", async () => {
    await setup();
    const { leadId: processed } = await runCase("C13");
    const waiting = await ingest(h, getCase("C14").incoming);
    const agents = await getSetting(h.db, "agents");
    const off = { ...agents, agents: { ...agents.agents, collecte: { ...agents.agents.collecte, actif: false } } };
    await setSetting(h.db, "agents", off, null);
    h.clock.advance(60 * 60_000);
    expect(await findLeadsToReprocess({ db: h.db, now: h.clock.now }, 10)).toEqual([]);

    await setSetting(h.db, "agents", agents, null);
    const ids = await findLeadsToReprocess({ db: h.db, now: h.clock.now }, 10);
    expect(ids).toEqual([waiting]);
    expect(ids).not.toContain(processed);
  });

  it("alerte une fois par demande encore « nouveau » après 30 minutes", async () => {
    await setup();
    const leadId = await ingest(h, getCase("C13").incoming);
    expect(await alertUnprocessedLeads(h.deps)).toEqual({ alerted: 0 });

    h.clock.advance(31 * 60_000);
    expect(await alertUnprocessedLeads(h.deps)).toEqual({ alerted: 1 });
    expect(await alertUnprocessedLeads(h.deps)).toEqual({ alerted: 0 });
    expect(await eventsOf(h.db, leadId, "alerte_non_traite")).toHaveLength(1);
    const alerts = h.telegram.sent.filter((m) => m.text.includes("Lead non traité"));
    expect(alerts).toHaveLength(1);
    expect(alerts[0].text).not.toMatch(/@|06 11/);
  });
});
