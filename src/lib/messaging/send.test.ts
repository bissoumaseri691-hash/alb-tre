import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "@/db/testing";
import { approvals, contacts, leads, messages, optOuts, settings, templates } from "@/db/schema";
import { getSetting, setSetting, SETTINGS_DEFAULTS } from "@/lib/settings";
import { addOptOut } from "./opt-out";
import { createFakeEmailProvider, createFakeSmsProvider, type FakeEmailProvider, type FakeSmsProvider } from "./providers";
import {
  buildEmailFooter,
  ApprovalNotGrantedError,
  EN_FILE_LEASE_MS,
  MessageSendError,
  sendApprovedMessage,
  sendTemplatedMessage,
  TemplateNotFoundError,
  type MessagingDeps,
  type SendTemplatedInput,
} from "./send";
import { fixedSendMode, insertContact, insertLead, insertTemplate, resetEnvCache, testEnvValues } from "./test-fixtures";
import { readUnsubscribeToken } from "./unsubscribe";

const NOW = new Date("2026-11-09T10:00:00Z");
const COMPANY = "Nettoyage Melun";
const PREFIX = `Assistant automatique de ${COMPANY}`;

let t: TestDb;
let email: FakeEmailProvider;
let sms: FakeSmsProvider;
let clock: Date;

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
  for (const table of [messages, approvals, optOuts, leads, contacts, templates, settings]) await t.db.delete(table);
  await setSetting(
    t.db,
    "societe",
    { ...SETTINGS_DEFAULTS.societe, nom: COMPANY, telephone: "01 64 00 00 00", adresse: "1 rue de la Gare, 77000 Melun" },
    null,
  );
  await insertTemplate(t.db, { key: "accuse_reception", channel: "email" });
  await insertTemplate(t.db, { key: "accuse_reception", channel: "sms" });
  email = createFakeEmailProvider();
  sms = createFakeSmsProvider();
  clock = NOW;
});

function deps(mode = fixedSendMode()): MessagingDeps {
  return { db: t.db, email, sms, now: () => clock, sendMode: mode };
}

async function setup(contactOverrides: Parameters<typeof insertContact>[1] = {}, leadOverrides: Parameters<typeof insertLead>[2] = {}) {
  const contact = await insertContact(t.db, contactOverrides);
  const lead = await insertLead(t.db, contact.id, leadOverrides);
  return { contact, lead };
}

function input(p: { contactId: string; leadId: string | null }, overrides: Partial<SendTemplatedInput> = {}): SendTemplatedInput {
  return {
    sentBy: "collecte",
    agent: "collecte",
    leadId: p.leadId,
    contactId: p.contactId,
    templateKey: "accuse_reception",
    channel: "email",
    variables: { prenom: "Marie", service: "Ménage fin de bail" },
    idempotencyKey: `lead:${p.leadId ?? "x"}:accuse:${overrides.channel ?? "email"}`,
    purpose: "reponse_demande",
    ...overrides,
  };
}

async function messageRow(id: string) {
  const [row] = await t.db.select().from(messages).where(eq(messages.id, id));
  return row;
}

function nothingSent() {
  expect(email.calls).toBe(0);
  expect(sms.calls).toBe(0);
}

describe("sendTemplatedMessage — envoi réel", () => {
  it("email : la réponse du client va à l'email de la société (Réglages > Société)", async () => {
    const societe = await getSetting(t.db, "societe");
    await setSetting(t.db, "societe", { ...societe, email: " Contact@Exemple.fr " }, null);
    const { contact, lead } = await setup();
    const out = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }));
    expect(out.status).toBe("envoye");
    expect(email.sent[0].replyTo).toBe("contact@exemple.fr");
  });

  it("pied de page : l'adresse affichée sur le site remplace celle du siège (siège au domicile)", () => {
    const company = { ...SETTINGS_DEFAULTS.societe, nom: COMPANY, adresse: "1 rue de la Gare, 77000 Melun", adressePublique: "77000 Melun" };
    const footer = buildEmailFooter(company, "https://app.exemple.fr/desinscription?t=x", "reponse_demande");
    expect(footer).toContain("77000 Melun");
    expect(footer).not.toContain("rue de la Gare");
  });

  it("email : envoyé sans mention IA, avec pied de page de désinscription et clé d'idempotence", async () => {
    const { contact, lead } = await setup();
    const out = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }));
    expect(out.status).toBe("envoye");

    expect(email.sent).toHaveLength(1);
    const sent = email.sent[0];
    expect(sent.to).toBe("marie.durand@exemple.fr");
    expect(sent.idempotencyKey).toBe(`lead:${lead.id}:accuse:email`);
    expect(sent.subject).toBe(`Votre demande – ${COMPANY}`);
    // Modèle de test encore écrit avec l'ancienne mention : elle est retirée, la majuscule remise.
    expect(sent.text.startsWith("Bonjour Marie, merci pour votre demande")).toBe(true);
    expect(sent.text).not.toContain(PREFIX);
    // Pied de page : identité de l'expéditeur + lien de désinscription valide pour CETTE adresse.
    expect(sent.text).toContain("1 rue de la Gare, 77000 Melun");
    expect(sent.text).toContain(`Pour ne plus recevoir de messages de ${COMPANY} : https://app.exemple.fr/desinscription?t=`);
    const token = decodeURIComponent(/desinscription\?t=([^\s]+)/.exec(sent.text)?.[1] ?? "");
    expect(readUnsubscribeToken(token, NOW)).toEqual({ kind: "email", value: "marie.durand@exemple.fr" });
    // En-têtes List-Unsubscribe (RFC 8058).
    expect(sent.headers?.["List-Unsubscribe"]).toMatch(/^<https:\/\/app\.exemple\.fr\/desinscription\/un-clic\?t=.+>$/);
    expect(sent.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    // Pas d'email de société réglé : pas d'adresse de réponse.
    expect(sent.replyTo).toBeUndefined();

    const row = await messageRow(out.messageId);
    expect(row).toMatchObject({
      status: "envoye",
      direction: "sortant",
      channel: "email",
      templateKey: "accuse_reception",
      recipient: "marie.durand@exemple.fr",
      providerId: "fake-email-1",
      attempts: 1,
      sentBy: "collecte",
      leadId: lead.id,
      contactId: contact.id,
    });
    expect(row.sentAt).toEqual(NOW);
    expect(row.content).toBe(sent.text);

    const [c] = await t.db.select().from(contacts).where(eq(contacts.id, contact.id));
    expect(c.lastContactAt).toEqual(NOW);
    const [l] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
    expect(l.firstResponseAt).toEqual(NOW);
  });

  it("SMS : envoyé au mobile E.164, sans mention IA ni pied de page", async () => {
    const { contact, lead } = await setup();
    const out = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }, { channel: "sms" }));
    expect(out.status).toBe("envoye");
    expect(sms.sent).toHaveLength(1);
    expect(sms.sent[0].to).toBe("+33612345678");
    expect(sms.sent[0].text.startsWith("Bonjour Marie")).toBe(true);
    expect(sms.sent[0].text).not.toContain(PREFIX);
    expect(sms.sent[0].text).not.toContain("desinscription");
    expect(email.calls).toBe(0);
  });

  it("aucune mention IA, même si un ancien modèle la contient encore (décision du 13 décembre 2026)", async () => {
    await t.db.delete(templates);
    await insertTemplate(t.db, { key: "accuse_reception", channel: "sms", body: "Assistant automatique de {{nom_societe}} : bonjour {{prenom}}, bien reçu." });
    await insertTemplate(t.db, { key: "accuse_reception", channel: "email", body: "Bonjour {{prenom}}, bien reçu." });
    const { contact, lead } = await setup();
    await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }, { channel: "sms" }));
    await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }, { channel: "email" }));
    expect(sms.sent[0].text).toBe("Bonjour Marie, bien reçu.");
    expect(email.sent[0].text.startsWith("Bonjour Marie, bien reçu.")).toBe(true);
  });

  it("l'appelant ne peut pas imposer le nom de la société ni le lien de désinscription", async () => {
    await t.db.delete(templates);
    await insertTemplate(t.db, {
      key: "accuse_reception",
      channel: "sms",
      body: "Assistant automatique de {{nom_societe}} : désinscription {{lien_desinscription}}",
    });
    const { contact, lead } = await setup();
    await sendTemplatedMessage(
      deps(),
      input(
        { contactId: contact.id, leadId: lead.id },
        { channel: "sms", variables: { prenom: "M", service: "x", nom_societe: "Arnaque", lien_desinscription: "https://pirate.example" } },
      ),
    );
    expect(sms.sent[0].text.startsWith("Désinscription https://app.exemple.fr/desinscription?t=")).toBe(true);
    expect(sms.sent[0].text).not.toContain("Arnaque");
    expect(sms.sent[0].text).not.toContain("pirate");
    expect(sms.sent[0].text).toContain("https://app.exemple.fr/desinscription?t=");
  });

  it("ne remplace pas une date de première réponse déjà connue", async () => {
    const earlier = new Date("2026-11-08T09:00:00Z");
    const { contact, lead } = await setup({}, { firstResponseAt: earlier });
    await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }));
    const [l] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
    expect(l.firstResponseAt).toEqual(earlier);
  });

  it("modèle introuvable : erreur, rien n'est écrit", async () => {
    const { contact, lead } = await setup();
    await expect(
      sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }, { templateKey: "inconnu" })),
    ).rejects.toBeInstanceOf(TemplateNotFoundError);
    expect(await t.db.select().from(messages)).toHaveLength(0);
  });

  it("valide l'entrée et la cohérence lead / contact", async () => {
    const { contact, lead } = await setup();
    const other = await insertContact(t.db, { email: "paul@exemple.fr", firstName: "Paul" });
    await expect(
      sendTemplatedMessage(deps(), input({ contactId: other.id, leadId: lead.id })),
    ).rejects.toThrow(/n'appartient pas/);
    await expect(
      sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }, { idempotencyKey: "k".repeat(257) })),
    ).rejects.toThrow();
    nothingSent();
  });
});

describe("sendTemplatedMessage — garde-fous", () => {
  it("email absent : bloqué « destinataire_absent »", async () => {
    const { contact, lead } = await setup({ email: null, emailNormalized: null });
    const out = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }));
    expect(out).toMatchObject({ status: "bloque", detail: "destinataire_absent" });
    nothingSent();
  });

  it("téléphone absent : SMS bloqué « destinataire_absent »", async () => {
    const { contact, lead } = await setup({ phone: null, phoneE164: null });
    const out = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }, { channel: "sms" }));
    expect(out).toMatchObject({ status: "bloque", detail: "destinataire_absent" });
    nothingSent();
  });

  it("numéro fixe : SMS bloqué « numero_non_mobile »", async () => {
    const { contact, lead } = await setup({ phone: "01 64 00 00 00" });
    const out = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }, { channel: "sms" }));
    expect(out).toMatchObject({ status: "bloque", detail: "numero_non_mobile" });
    nothingSent();
  });

  it("opposition enregistrée sur le contact : bloqué « opposition »", async () => {
    const { contact, lead } = await setup({ oppositionAt: new Date("2026-11-01T00:00:00Z") });
    const out = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }));
    expect(out).toMatchObject({ status: "bloque", detail: "opposition" });
    nothingSent();
  });

  it("liste d'opposition (email) : bloque aussi le SMS de la même personne", async () => {
    const { contact, lead } = await setup();
    // Opposition enregistrée sans toucher au contact (ex. contact recréé après purge).
    await addOptOut(t.db, { kind: "email", value: "MARIE.DURAND@exemple.fr", source: "test" });
    await t.db.update(contacts).set({ oppositionAt: null }).where(eq(contacts.id, contact.id));
    const out = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }, { channel: "sms" }));
    expect(out).toMatchObject({ status: "bloque", detail: "opposition" });
    nothingSent();
  });

  it("liste d'opposition (téléphone) : bloque l'email", async () => {
    const { contact, lead } = await setup();
    await addOptOut(t.db, { kind: "phone", value: "+33 6 12 34 56 78", source: "test" });
    await t.db.update(contacts).set({ oppositionAt: null }).where(eq(contacts.id, contact.id));
    const out = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }));
    expect(out).toMatchObject({ status: "bloque", detail: "opposition" });
    nothingSent();
  });

  it("particulier sans consentement : bloqué « consentement_absent »", async () => {
    const { contact, lead } = await setup({ consentAt: null });
    const out = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }));
    expect(out).toMatchObject({ status: "bloque", detail: "consentement_absent" });
    nothingSent();
  });

  it("professionnel sans consentement, demande entrante : autorisé (B2B)", async () => {
    const { contact, lead } = await setup({ consentAt: null, type: "pro" });
    const out = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }));
    expect(out.status).toBe("envoye");
  });

  it("lead non entrant (veille) : « reponse_demande » bloquée même avec consentement", async () => {
    const { contact, lead } = await setup({}, { source: "veille_bodacc" });
    const out = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }));
    expect(out).toMatchObject({ status: "bloque", detail: "consentement_absent" });
    nothingSent();
  });

  it("lead du formulaire du site : autorisé", async () => {
    const { contact, lead } = await setup({}, { source: "site" });
    expect((await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }))).status).toBe("envoye");
  });

  it("prospection : uniquement vers un professionnel", async () => {
    const part = await setup();
    const out = await sendTemplatedMessage(
      deps(),
      input({ contactId: part.contact.id, leadId: part.lead.id }, { purpose: "prospection", idempotencyKey: "p1" }),
    );
    expect(out).toMatchObject({ status: "bloque", detail: "consentement_absent" });
    nothingSent();

    const pro = await setup({ type: "pro", consentAt: null, email: "contact@entreprise.fr" }, { source: "veille_boamp" });
    const ok = await sendTemplatedMessage(
      deps(),
      input({ contactId: pro.contact.id, leadId: pro.lead.id }, { purpose: "prospection", idempotencyKey: "p2" }),
    );
    // Prospection : toujours validée un par un, même avec un modèle pré-approuvé (5b-2).
    expect(ok.status).toBe("en_attente_validation");
    const [approval] = await t.db.select().from(approvals).where(eq(approvals.id, ok.approvalId!));
    expect(approval.type).toBe("email_prospection");
    expect((await messageRow(ok.messageId)).content).toContain("activité professionnelle");
    nothingSent();
  });

  it("relance et avis : consentement obligatoire (règle stricte, même pour un pro)", async () => {
    const pro = await setup({ type: "pro", consentAt: null });
    for (const purpose of ["relance", "avis"] as const) {
      const out = await sendTemplatedMessage(
        deps(),
        input({ contactId: pro.contact.id, leadId: pro.lead.id }, { purpose, idempotencyKey: `k-${purpose}` }),
      );
      expect(out).toMatchObject({ status: "bloque", detail: "consentement_absent" });
    }
    nothingSent();
    const ok = await setup({ email: "client@exemple.fr" });
    expect(
      (await sendTemplatedMessage(deps(), input({ contactId: ok.contact.id, leadId: ok.lead.id }, { purpose: "avis", idempotencyKey: "k-avis-ok" })))
        .status,
    ).toBe("envoye");
  });

  it("agent arrêté : bloqué « agent_arrete »", async () => {
    const { contact, lead } = await setup();
    const out = await sendTemplatedMessage(
      deps(fixedSendMode({ canRun: false, reason: "agent_arrete" })),
      input({ contactId: contact.id, leadId: lead.id }),
    );
    expect(out).toMatchObject({ status: "bloque", detail: "agent_arrete" });
    nothingSent();
  });

  it("un message bloqué est enregistré une seule fois (clé d'idempotence)", async () => {
    const { contact, lead } = await setup({ consentAt: null });
    const a = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }));
    const b = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }));
    expect(b).toEqual(a);
    expect(await t.db.select().from(messages)).toHaveLength(1);
  });
});

describe("sendTemplatedMessage — validation humaine et simulation", () => {
  it("modèle non pré-approuvé : demande de validation créée, rien n'est envoyé", async () => {
    await t.db.update(templates).set({ approvedAt: null });
    const { contact, lead } = await setup();
    const out = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }));
    expect(out.status).toBe("en_attente_validation");
    expect(out.approvalId).toBeDefined();
    nothingSent();

    const [approval] = await t.db.select().from(approvals);
    expect(approval).toMatchObject({
      id: out.approvalId,
      type: "message",
      objectType: "message",
      objectId: out.messageId,
      leadId: lead.id,
      proposedBy: "collecte",
      status: "en_attente",
    });
    expect(approval.summary).toContain("Accusé de réception");
    expect(approval.summary).toContain("Marie");
    expect(approval.summary).not.toMatch(/@|\d{2}/);
    expect(approval.preview).toMatchObject({ channel: "email", templateKey: "accuse_reception" });
    expect(String(approval.preview.content)).not.toContain(PREFIX);

    const row = await messageRow(out.messageId);
    expect(row.approvalId).toBe(out.approvalId);
    expect(row.status).toBe("en_attente_validation");

    // Rejouer l'étape ne crée ni second message ni seconde validation.
    expect(await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }))).toEqual(out);
    expect(await t.db.select().from(approvals)).toHaveLength(1);
    expect(await t.db.select().from(messages)).toHaveLength(1);
  });

  it("modèle non pré-approuvé en simulation : la validation est quand même demandée", async () => {
    await t.db.update(templates).set({ approvedAt: null });
    const { contact, lead } = await setup();
    const out = await sendTemplatedMessage(deps(fixedSendMode({ simulation: true })), input({ contactId: contact.id, leadId: lead.id }));
    expect(out.status).toBe("en_attente_validation");
    nothingSent();
  });

  it("simulation : statut « simule », rien n'est envoyé, aucune date de réponse", async () => {
    const { contact, lead } = await setup();
    const out = await sendTemplatedMessage(deps(fixedSendMode({ simulation: true })), input({ contactId: contact.id, leadId: lead.id }));
    expect(out.status).toBe("simule");
    nothingSent();
    const row = await messageRow(out.messageId);
    expect(row.content).not.toContain(PREFIX);
    expect(row.sentAt).toBeNull();
    const [l] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
    expect(l.firstResponseAt).toBeNull();
    // Désactiver la simulation ensuite n'envoie pas rétroactivement ce message.
    expect((await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }))).status).toBe("simule");
    nothingSent();
  });

  it("résolveur par défaut : simulation globale activée par défaut => rien ne part", async () => {
    const { contact, lead } = await setup();
    const out = await sendTemplatedMessage(
      { db: t.db, email, sms, now: () => NOW },
      input({ contactId: contact.id, leadId: lead.id }),
    );
    expect(out.status).toBe("simule");
    nothingSent();
  });

  it("résolveur par défaut : simulation désactivée et agent actif => envoyé", async () => {
    const agents = await getSetting(t.db, "agents");
    await setSetting(t.db, "agents", { ...agents, simulationGlobale: false }, null);
    const { contact, lead } = await setup();
    const out = await sendTemplatedMessage(
      { db: t.db, email, sms, now: () => NOW },
      input({ contactId: contact.id, leadId: lead.id }),
    );
    expect(out.status).toBe("envoye");
  });

  it("résolveur par défaut : agent arrêté => bloqué", async () => {
    const agents = await getSetting(t.db, "agents");
    await setSetting(
      t.db,
      "agents",
      { ...agents, simulationGlobale: false, agents: { ...agents.agents, relances: { actif: false, simulation: false, critique: false } } },
      null,
    );
    const { contact, lead } = await setup();
    const out = await sendTemplatedMessage(
      { db: t.db, email, sms, now: () => NOW },
      input({ contactId: contact.id, leadId: lead.id }, { agent: "relances", sentBy: "relances", purpose: "relance" }),
    );
    expect(out).toMatchObject({ status: "bloque", detail: "agent_arrete" });
    nothingSent();
  });
});

describe("sendTemplatedMessage — idempotence et reprises", () => {
  it("même clé deux fois : un seul appel au fournisseur", async () => {
    const { contact, lead } = await setup();
    const a = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }));
    const b = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }));
    expect(b).toEqual(a);
    expect(email.calls).toBe(1);
    expect(await t.db.select().from(messages)).toHaveLength(1);
  });

  it("deux envois simultanés avec la même clé : un seul appel au fournisseur", async () => {
    const { contact, lead } = await setup();
    const [a, b] = await Promise.all([
      sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id })),
      sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id })),
    ]);
    expect(a.messageId).toBe(b.messageId);
    expect(email.calls).toBe(1);
    expect(await t.db.select().from(messages)).toHaveLength(1);
  });

  it("échec du fournisseur : « echec » puis la reprise réussit sur la même ligne", async () => {
    const { contact, lead } = await setup();
    email.failNext(1, new Error("Resend : rate_limit_exceeded pour marie.durand@exemple.fr"));
    const err = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MessageSendError);

    const [failed] = await t.db.select().from(messages);
    expect(failed.status).toBe("echec");
    expect(failed.attempts).toBe(1);
    expect(failed.statusDetail).toContain("rate_limit_exceeded");
    expect(failed.statusDetail).not.toContain("marie.durand@");

    clock = new Date(NOW.getTime() + 60_000);
    const retry = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }));
    expect(retry).toEqual({ messageId: failed.id, status: "envoye" });
    const rows = await t.db.select().from(messages);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "envoye", attempts: 2, statusDetail: null });
    expect(email.calls).toBe(2);
    expect(email.sent).toHaveLength(1);
    // Même clé d'idempotence ET même contenu à la reprise (exigé par Resend).
    expect(email.sent[0].idempotencyKey).toBe(failed.idempotencyKey);
    expect(email.sent[0].text).toBe(failed.content);
  });

  it("reprise après échec : l'opposition entre-temps bloque l'envoi", async () => {
    const { contact, lead } = await setup();
    email.failNext(1);
    await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id })).catch(() => undefined);
    await addOptOut(t.db, { kind: "email", value: "marie.durand@exemple.fr", source: "test" });
    const out = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }));
    expect(out).toMatchObject({ status: "bloque", detail: "opposition" });
    expect(email.sent).toHaveLength(0);
  });

  it("message resté « en_file » : pas de double envoi pendant le verrou, reprise après", async () => {
    const { contact, lead } = await setup();
    // Simule un processus interrompu après l'insertion en file, avant l'appel au fournisseur.
    const [row] = await t.db
      .insert(messages)
      .values({
        leadId: lead.id,
        contactId: contact.id,
        direction: "sortant",
        channel: "sms",
        templateKey: "accuse_reception",
        recipient: "+33612345678",
        content: `${PREFIX} : bonjour`,
        status: "en_file",
        idempotencyKey: "interrompu",
        sentBy: "collecte",
        createdAt: NOW,
        updatedAt: NOW,
      })
      .returning();
    const again = input({ contactId: contact.id, leadId: lead.id }, { channel: "sms", idempotencyKey: "interrompu" });

    clock = new Date(NOW.getTime() + 60_000);
    expect(await sendTemplatedMessage(deps(), again)).toEqual({ messageId: row.id, status: "en_file", detail: "envoi_en_cours" });
    expect(sms.calls).toBe(0);

    clock = new Date(NOW.getTime() + EN_FILE_LEASE_MS + 1000);
    expect(await sendTemplatedMessage(deps(), again)).toEqual({ messageId: row.id, status: "envoye" });
    expect(sms.sent).toHaveLength(1);
    expect(sms.sent[0].idempotencyKey).toBe("interrompu");
  });
});

describe("sendApprovedMessage", () => {
  async function pendingMessage(channel: "email" | "sms" = "email") {
    await t.db.update(templates).set({ approvedAt: null });
    const { contact, lead } = await setup();
    const out = await sendTemplatedMessage(deps(), input({ contactId: contact.id, leadId: lead.id }, { channel }));
    expect(out.status).toBe("en_attente_validation");
    return { contact, lead, out, approvalId: out.approvalId as string };
  }
  const OWNER = "8f0e2a6c-3b1d-4c55-9a77-1e2f3a4b5c6d";

  it("validation encore en attente : refuse d'envoyer", async () => {
    const { out } = await pendingMessage();
    await expect(sendApprovedMessage(deps(), { messageId: out.messageId, approverId: OWNER })).rejects.toBeInstanceOf(
      ApprovalNotGrantedError,
    );
    nothingSent();
  });

  it("validation accordée : envoyé une seule fois", async () => {
    const { out, approvalId, lead } = await pendingMessage();
    await t.db.update(approvals).set({ status: "valide", decidedAt: NOW }).where(eq(approvals.id, approvalId));
    const sent = await sendApprovedMessage(deps(), { messageId: out.messageId, approverId: OWNER });
    expect(sent).toEqual({ messageId: out.messageId, status: "envoye" });
    expect(email.sent).toHaveLength(1);
    // Brouillon écrit avec l'ancienne mention : elle ne part pas.
    expect(email.sent[0].text.startsWith("Bonjour")).toBe(true);
    expect(email.sent[0].text).not.toContain(PREFIX);
    expect(email.sent[0].text).toContain("/desinscription?t=");

    const again = await sendApprovedMessage(deps(), { messageId: out.messageId, approverId: OWNER });
    expect(again.status).toBe("envoye");
    expect(email.calls).toBe(1);
    const [l] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
    expect(l.firstResponseAt).toEqual(NOW);
  });

  it("validation « modifie » : le pied de page est réimposé, sans mention IA", async () => {
    const { out, approvalId } = await pendingMessage();
    await t.db.update(approvals).set({ status: "modifie" }).where(eq(approvals.id, approvalId));
    await t.db.update(messages).set({ content: "Bonjour Marie, texte modifié par le dirigeant." }).where(eq(messages.id, out.messageId));
    await sendApprovedMessage(deps(), { messageId: out.messageId, approverId: OWNER });
    const text = email.sent[0].text;
    expect(text.startsWith("Bonjour Marie, texte modifié par le dirigeant.")).toBe(true);
    expect(text).toContain(`Pour ne plus recevoir de messages de ${COMPANY} : https://app.exemple.fr/desinscription?t=`);
    expect((await messageRow(out.messageId)).content).toBe(text);
  });

  it("validation refusée : jamais envoyé, message bloqué", async () => {
    const { out, approvalId } = await pendingMessage();
    await t.db.update(approvals).set({ status: "refuse" }).where(eq(approvals.id, approvalId));
    const res = await sendApprovedMessage(deps(), { messageId: out.messageId, approverId: OWNER });
    expect(res).toMatchObject({ status: "bloque", detail: "validation_refusee" });
    nothingSent();
  });

  it("revérifie l'opposition : la personne s'est désinscrite entre-temps", async () => {
    const { out, approvalId } = await pendingMessage("sms");
    await t.db.update(approvals).set({ status: "valide" }).where(eq(approvals.id, approvalId));
    await addOptOut(t.db, { kind: "phone", value: "0612345678", source: "lien_desinscription" });
    const res = await sendApprovedMessage(deps(), { messageId: out.messageId, approverId: OWNER });
    expect(res).toMatchObject({ status: "bloque", detail: "opposition" });
    nothingSent();
  });

  it("respecte la simulation au moment de l'envoi", async () => {
    const { out, approvalId } = await pendingMessage();
    await t.db.update(approvals).set({ status: "valide" }).where(eq(approvals.id, approvalId));
    const res = await sendApprovedMessage(deps(fixedSendMode({ simulation: true })), { messageId: out.messageId, approverId: OWNER });
    expect(res.status).toBe("simule");
    nothingSent();
  });

  it("la décision humaine prime sur l'interrupteur de l'agent (mais pas sur la simulation)", async () => {
    const { out, approvalId } = await pendingMessage();
    await t.db.update(approvals).set({ status: "valide" }).where(eq(approvals.id, approvalId));
    const res = await sendApprovedMessage(deps(fixedSendMode({ canRun: false, reason: "plafond_ia_atteint" })), {
      messageId: out.messageId,
      approverId: OWNER,
    });
    expect(res.status).toBe("envoye");
    expect(email.sent).toHaveLength(1);
  });

  it("échec du fournisseur puis reprise", async () => {
    const { out, approvalId } = await pendingMessage();
    await t.db.update(approvals).set({ status: "valide" }).where(eq(approvals.id, approvalId));
    email.failNext(1);
    await expect(sendApprovedMessage(deps(), { messageId: out.messageId, approverId: OWNER })).rejects.toBeInstanceOf(MessageSendError);
    expect((await messageRow(out.messageId)).status).toBe("echec");
    const res = await sendApprovedMessage(deps(), { messageId: out.messageId, approverId: OWNER });
    expect(res.status).toBe("envoye");
    expect(email.sent).toHaveLength(1);
    expect((await messageRow(out.messageId)).attempts).toBe(2);
  });

  it("deux validations simultanées : un seul envoi", async () => {
    const { out, approvalId } = await pendingMessage();
    await t.db.update(approvals).set({ status: "valide" }).where(eq(approvals.id, approvalId));
    await Promise.all([
      sendApprovedMessage(deps(), { messageId: out.messageId, approverId: OWNER }),
      sendApprovedMessage(deps(), { messageId: out.messageId, approverId: OWNER }),
    ]);
    expect(email.calls).toBe(1);
  });

  it("message sans demande de validation : refus", async () => {
    const { contact, lead } = await setup();
    const out = await sendTemplatedMessage(deps(fixedSendMode({ simulation: true })), input({ contactId: contact.id, leadId: lead.id }));
    await expect(sendApprovedMessage(deps(), { messageId: out.messageId, approverId: OWNER })).rejects.toBeInstanceOf(
      ApprovalNotGrantedError,
    );
  });
});
