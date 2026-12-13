/**
 * Intégration entre modules (vague 1), sur une vraie base PGlite et les VRAIS modules :
 * settings, geo, crm, meta, ai, agents, messaging, notify. Seuls les services externes
 * (API Graph, géocodeur, modèle IA, Resend, Brevo, Telegram) sont remplacés par leurs
 * faux clients officiels. Aucun accès réseau.
 *
 * Chaque module a ses propres tests, écrits avec des faux des AUTRES modules : ce fichier
 * vérifie que les pièces s'emboîtent réellement (réglages par défaut lus par un module et
 * écrits par un autre, schéma partagé, garde-fous de bout en bout).
 */
import { randomUUID } from "node:crypto";
import { count, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { agentRuns, approvals, messages, serviceAreas, settings, templates, users } from "@/db/schema";
import type { Db } from "@/db/types";
import { createTestDb, type TestDb } from "@/db/testing";
import { __resetEnvForTests } from "@/lib/env";
import { getSetting, seedDefaultSettings, setSetting, withCompanyName } from "@/lib/settings";
import { createFakeGeocoder, evaluateZone, getActiveServiceArea, seedDefaultServiceArea } from "@/lib/geo";
import { changeLeadStatus, getLeadDetail, ingestIncomingLead, updateLeadLocation } from "@/lib/crm";
import { createFakeMetaGraphClient, mapMetaLeadToIncoming, type MetaLead } from "@/lib/meta";
import { callStructured, createFakeLlmClient } from "@/lib/ai";
import { getAgentControl } from "@/lib/agents";
import {
  createFakeEmailProvider,
  createFakeSmsProvider,
  seedDefaultTemplates,
  sendApprovedMessage,
  sendTemplatedMessage,
  type MessagingDeps,
} from "@/lib/messaging";
import { createFakeTelegramClient, notifyOwners } from "@/lib/notify";

const NOW = new Date("2026-11-09T10:00:00Z"); // 11 h à Paris : dans la plage SMS
const COMPANY = "Nettoyage Test";

let t: TestDb;
let db: Db;

beforeEach(async () => {
  vi.stubEnv("APP_ENV", "test");
  vi.stubEnv("APP_URL", "https://app.exemple.fr");
  vi.stubEnv("TOKEN_SIGNING_SECRET", "secret-de-test-integration-0123456789-abcdef");
  vi.stubEnv("OPT_OUT_PEPPER", "poivre-de-test-integration");
  __resetEnvForTests();
  t = await createTestDb();
  db = t.db;
});

afterEach(async () => {
  await t.close();
  vi.unstubAllEnvs();
  __resetEnvForTests();
});

/** Même enchaînement que scripts/seed.ts. */
async function seedAll(target: Db): Promise<void> {
  await target.transaction(async (tx) => {
    await seedDefaultSettings(tx);
    await seedDefaultServiceArea(tx);
    await seedDefaultTemplates(tx);
  });
}

async function countRows(target: Db) {
  const [s] = await target.select({ n: count() }).from(settings);
  const [z] = await target.select({ n: count() }).from(serviceAreas);
  const [tp] = await target.select({ n: count() }).from(templates);
  return { settings: s.n, zones: z.n, templates: tp.n };
}

function metaLead(id: string): MetaLead {
  return {
    id,
    created_time: "2026-11-09T09:58:00+0000",
    form_id: "222",
    ad_id: "555",
    adset_id: "444",
    campaign_id: "333",
    field_data: [
      { name: "full_name", values: ["Camille Martin"] },
      { name: "email", values: ["Camille.Martin@Exemple.fr"] },
      { name: "phone_number", values: ["+33612345678"] },
      { name: "post_code", values: ["77000"] },
      { name: "city", values: ["Melun"] },
      { name: "service", values: ["fin_de_bail"] },
      { name: "surface", values: ["45 m2"] },
    ],
    custom_disclaimer_responses: [{ checkbox_key: "consentement", is_checked: "1" }],
  };
}

describe("valeurs de départ (scripts/seed.ts)", () => {
  it("insère réglages, zone et modèles, et reste idempotent", async () => {
    await seedAll(db);
    const first = await countRows(db);
    expect(first).toEqual({ settings: 15, zones: 1, templates: 21 });

    await seedAll(db);
    expect(await countRows(db)).toEqual(first);

    // Aucun modèle n'est pré-approuvé : tout passe par la file de validation au départ.
    const approved = await db.select().from(templates);
    expect(approved.every((tpl) => tpl.approvedAt === null)).toBe(true);

    // Le mode simulation global est activé au départ.
    expect((await getSetting(db, "agents")).simulationGlobale).toBe(true);
  });

  it("les prix par défaut couvrent les deux modèles configurés (le plafond IA fonctionne)", async () => {
    await seedAll(db);
    const ia = await getSetting(db, "ia");
    expect(Object.keys(ia.prixModeles)).toEqual(expect.arrayContaining([ia.modeleTri, ia.modeleRedaction]));
  });
});

describe("parcours d'une demande Meta à travers tous les modules", () => {
  it("Meta -> CRM -> zone -> IA journalisée -> statut -> messages validés -> Telegram", async () => {
    await seedAll(db);
    const societe = await getSetting(db, "societe");
    await setSetting(db, "societe", { ...societe, nom: COMPANY, telephone: "01 60 00 00 00" }, null);

    // 1. Meta : lecture du lead (faux client Graph) puis conversion avec les réglages par défaut.
    const leadgenId = "1234567890123456";
    const graph = createFakeMetaGraphClient({ [leadgenId]: metaLead(leadgenId) });
    const collecte = await getSetting(db, "collecte");
    const incoming = mapMetaLeadToIncoming(await graph.fetchLead(leadgenId), {
      mapping: collecte.correspondanceFormulaireMeta,
      consentText: withCompanyName(collecte.texteConsentementMeta, COMPANY),
      pageId: "111",
      receivedAt: NOW,
    });
    expect(incoming.source).toBe("meta_lead_ads");
    expect(incoming.sourceRef).toBe(leadgenId);
    expect(incoming.consent?.text).toContain(COMPANY);
    expect(incoming.known.service).toBe("fin_de_bail");
    expect(incoming.known.surfaceM2).toBe(45);

    // 2. CRM : création, puis rejeu du même webhook sans doublon.
    const ingested = await ingestIncomingLead(db, incoming);
    expect(ingested.created).toBe(true);
    if (!ingested.created) throw new Error("inattendu");
    const { lead, contact } = ingested;
    expect(contact.consentAt).not.toBeNull();
    // Le lieu d'intervention appartient à la demande (un contact peut avoir plusieurs sites).
    expect(lead).toMatchObject({ postcode: "77000", city: "Melun", lat: null, distanceKm: null });
    const replay = await ingestIncomingLead(db, incoming);
    expect(replay).toMatchObject({ created: false, lead: { id: lead.id } });

    // 3. Géographie : faux géocodeur, zone par défaut (Melun, 25 km), lieu de la DEMANDE géocodé
    //    puis enregistré sur la demande (et recopié sur le contact : dernière adresse connue).
    const geocoder = createFakeGeocoder(() => ({
      lat: 48.539655,
      lng: 2.660651,
      label: "16 Rue Paul Doumer 77000 Melun",
      postcode: "77000",
      city: "Melun",
      citycode: "77288",
      score: 0.95,
      type: "housenumber",
    }));
    const point = await geocoder.geocode({ address: lead.addressRaw, postcode: lead.postcode, city: lead.city });
    expect(point).not.toBeNull();
    if (!point) throw new Error("inattendu");
    const verdict = evaluateZone(point, await getActiveServiceArea(db));
    expect(verdict.inZone).toBe(true);
    expect(verdict.distanceKm).toBeLessThan(1);
    await updateLeadLocation(db, lead.id, {
      addressLabel: point.label,
      postcode: point.postcode,
      city: point.city,
      citycode: point.citycode,
      lat: point.lat,
      lng: point.lng,
      distanceKm: verdict.distanceKm,
    });

    // 4. IA : appel structuré journalisé dans agent_runs, coût calculé avec les prix par défaut.
    const ia = await getSetting(db, "ia");
    const llm = createFakeLlmClient([JSON.stringify({ service: "fin_de_bail", champsManquants: [] })]);
    const result = await callStructured(
      { db, llm, now: () => NOW },
      {
        agent: "collecte",
        step: "extraction",
        leadId: lead.id,
        model: ia.modeleTri,
        system: "Extrais les champs de la demande.",
        userContent: "<demande>Ménage fin de bail, 45 m2</demande>",
        schema: z.object({ service: z.enum(["fin_de_bail", "autre"]), champsManquants: z.array(z.string()) }),
      },
    );
    expect(result).toMatchObject({ ok: true, data: { service: "fin_de_bail" }, attempts: 1 });
    const runs = await db.select().from(agentRuns).where(eq(agentRuns.leadId, lead.id));
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ agent: "collecte", step: "extraction", status: "ok", model: ia.modeleTri });
    expect(runs[0].costMicroEur).toBeGreaterThan(0);
    expect(Number.isInteger(runs[0].costMicroEur)).toBe(true);
    // Simulation globale active par défaut : la trace le dit.
    expect(runs[0].simulated).toBe(true);
    expect((await getAgentControl(db, "collecte", NOW)).canRun).toBe(true);

    // 5. Statut : l'agent qualifie la demande.
    const qualified = await changeLeadStatus(db, { leadId: lead.id, to: "qualifie", actorType: "agent" });
    expect(qualified.status).toBe("qualifie");
    expect(qualified.qualifiedAt).not.toBeNull();

    // 6. Messages : modèle non approuvé => file de validation, rien ne part.
    const email = createFakeEmailProvider();
    const sms = createFakeSmsProvider();
    const deps: MessagingDeps = { db, email, sms, now: () => NOW };
    const baseInput = {
      sentBy: "agent:collecte",
      agent: "collecte" as const,
      leadId: lead.id,
      contactId: contact.id,
      templateKey: "accuse_reception",
      variables: { prenom: "Camille", service: "Ménage fin de bail" },
      purpose: "reponse_demande" as const,
    };
    const pending = await sendTemplatedMessage(deps, {
      ...baseInput,
      channel: "email",
      idempotencyKey: `accuse_reception:${lead.id}:email`,
    });
    expect(pending.status).toBe("en_attente_validation");
    expect(pending.approvalId).toBeDefined();
    expect(email.sent).toHaveLength(0);
    const [approval] = await db.select().from(approvals).where(eq(approvals.id, pending.approvalId!));
    expect(approval.summary).not.toContain("@");
    expect(approval.summary).not.toMatch(/\d{6,}/);

    // 7. Validation humaine => envoi, en simulation (rien ne part réellement).
    await db.update(approvals).set({ status: "valide" }).where(eq(approvals.id, approval.id));
    const approvedSim = await sendApprovedMessage(deps, { messageId: pending.messageId, approverId: "proprietaire" });
    expect(approvedSim.status).toBe("simule");
    expect(email.sent).toHaveLength(0);

    // 8. Modèle pré-approuvé + simulation désactivée : envoi réel (faux fournisseur), le SMS nomme la société.
    await db.update(templates).set({ approvedAt: NOW }).where(eq(templates.key, "accuse_reception"));
    const agentsSettings = await getSetting(db, "agents");
    await setSetting(db, "agents", { ...agentsSettings, simulationGlobale: false }, null);
    const sent = await sendTemplatedMessage(deps, {
      ...baseInput,
      channel: "sms",
      idempotencyKey: `accuse_reception:${lead.id}:sms`,
    });
    expect(sent.status).toBe("envoye");
    expect(sms.sent).toHaveLength(1);
    expect(sms.sent[0].text.startsWith(`${COMPANY} : bonjour`)).toBe(true);
    expect(sms.sent[0].text).not.toContain("Assistant automatique");
    expect(sms.sent[0].to).toBe("+33612345678");

    // Rejeu de la même étape : aucun second envoi.
    const again = await sendTemplatedMessage(deps, {
      ...baseInput,
      channel: "sms",
      idempotencyKey: `accuse_reception:${lead.id}:sms`,
    });
    expect(again.messageId).toBe(sent.messageId);
    expect(sms.sent).toHaveLength(1);

    // 9. Fiche complète : historique, messages et position visibles par le tableau de bord.
    const detail = await getLeadDetail(db, lead.id);
    expect(detail?.lead.status).toBe("qualifie");
    expect(detail?.lead).toMatchObject({ citycode: "77288", city: "Melun", addressLabel: "16 Rue Paul Doumer 77000 Melun" });
    expect(detail?.lead.distanceKm).toBeLessThan(1);
    expect(detail?.contact.distanceKm).toBe(detail?.lead.distanceKm);
    expect(detail?.events.map((e) => e.type)).toEqual(expect.arrayContaining(["recu", "geocode", "statut_change"]));
    expect(detail?.messages.map((m) => m.status).sort()).toEqual(["envoye", "simule"]);
    const allMessages = await db.select().from(messages);
    expect(allMessages).toHaveLength(2);

    // 10. Telegram : prénom, service, lien — jamais de téléphone ni d'email.
    await db.insert(users).values({
      id: randomUUID(),
      email: "proprietaire@exemple.fr",
      fullName: "Propriétaire Test",
      role: "proprietaire",
      telegramChatId: "424242",
    });
    const telegram = createFakeTelegramClient();
    const notified = await notifyOwners(
      { db, telegram, appUrl: "https://app.exemple.fr" },
      { kind: "lead_qualifie", firstName: "Camille", service: "fin_de_bail", amountCents: null, path: `/leads/${lead.id}` },
    );
    expect(notified.sent).toBe(1);
    expect(telegram.sent).toHaveLength(1);
    const text = telegram.sent[0].text;
    expect(text).toContain("Camille");
    expect(text).toContain(`https://app.exemple.fr/leads/${lead.id}`);
    expect(text).not.toContain("@");
    expect(text).not.toContain("612345678");
    expect(text).not.toContain("[SIMULATION]");
  });

  it("une demande hors zone est détectée avec la zone par défaut", async () => {
    await seedAll(db);
    // Notre-Dame de Paris : environ 41 km du dépôt par défaut (Melun), rayon 25 km.
    const verdict = evaluateZone({ lat: 48.852968, lng: 2.349902, citycode: "75104" }, await getActiveServiceArea(db));
    expect(verdict).toMatchObject({ inZone: false, rule: "hors_rayon" });
  });

  it("un agent arrêté ne consomme pas d'IA et n'envoie rien", async () => {
    await seedAll(db);
    const agentsSettings = await getSetting(db, "agents");
    await setSetting(
      db,
      "agents",
      {
        ...agentsSettings,
        simulationGlobale: false,
        agents: { ...agentsSettings.agents, collecte: { ...agentsSettings.agents.collecte, actif: false } },
      },
      null,
    );
    const llm = createFakeLlmClient([]);
    const result = await callStructured(
      { db, llm, now: () => NOW },
      {
        agent: "collecte",
        step: "extraction",
        model: "claude-haiku-5-5",
        system: "x",
        userContent: "y",
        schema: z.object({ a: z.string() }),
      },
    );
    expect(result).toMatchObject({ ok: false, reason: "agent_arrete" });
    expect(llm.calls).toHaveLength(0);

    const ingested = await ingestIncomingLead(
      db,
      mapMetaLeadToIncoming(metaLead("9999999999999999"), {
        mapping: (await getSetting(db, "collecte")).correspondanceFormulaireMeta,
        consentText: "J'accepte d'être recontacté",
        receivedAt: NOW,
      }),
    );
    if (!ingested.created) throw new Error("inattendu");
    await db.update(templates).set({ approvedAt: NOW });
    const email = createFakeEmailProvider();
    const outcome = await sendTemplatedMessage(
      { db, email, sms: createFakeSmsProvider(), now: () => NOW },
      {
        sentBy: "agent:collecte",
        agent: "collecte",
        leadId: ingested.lead.id,
        contactId: ingested.contact.id,
        templateKey: "accuse_reception",
        channel: "email",
        variables: { prenom: "Camille", service: "Ménage fin de bail" },
        idempotencyKey: `accuse_reception:${ingested.lead.id}:email`,
        purpose: "reponse_demande",
      },
    );
    expect(outcome.status).toBe("bloque");
    expect(email.sent).toHaveLength(0);
  });
});
