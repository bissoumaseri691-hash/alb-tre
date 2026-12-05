import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asc, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "@/db/testing";
import { approvals, contacts, leadEvents, leads, messages, optOuts, settings, templates, users } from "@/db/schema";
import { insertUser } from "@/lib/crm/test-fixtures";
import {
  addOptOut,
  createFakeEmailProvider,
  createFakeSmsProvider,
  MessageSendError,
  sendTemplatedMessage,
  type FakeEmailProvider,
  type FakeSmsProvider,
  type MessagingDeps,
} from "@/lib/messaging";
import {
  fixedSendMode,
  insertContact,
  insertLead,
  insertTemplate,
  resetEnvCache,
  testEnvValues,
} from "@/lib/messaging/test-fixtures";
import { setSetting, SETTINGS_DEFAULTS } from "@/lib/settings";
import {
  APPROVAL_DECISION_EVENT_TYPE,
  ApprovalAlreadyDecidedError,
  ApprovalNotFoundError,
  ApprovalProcessingPendingError,
  ApprovalValidationError,
  countPendingApprovals,
  decideApproval,
  listApprovals,
  processApprovalDecision,
} from "./index";

const NOW = new Date("2026-11-09T10:00:00Z");
const DECIDED_AT = new Date("2026-11-09T10:30:00Z");
const COMPANY = "Nettoyage Melun";
const PREFIX = `Assistant automatique de ${COMPANY}`;
const UNKNOWN_ID = "3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b";

let t: TestDb;
let email: FakeEmailProvider;
let sms: FakeSmsProvider;
let ownerId: string;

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
  for (const table of [messages, approvals, optOuts, leads, contacts, templates, settings, users]) await t.db.delete(table);
  await setSetting(t.db, "societe", { ...SETTINGS_DEFAULTS.societe, nom: COMPANY, telephone: "01 64 00 00 00" }, null);
  // Modèles NON pré-approuvés : chaque envoi passe par la file de validation.
  await insertTemplate(t.db, { key: "complement_infos", channel: "email", approvedAt: null });
  await insertTemplate(t.db, { key: "complement_infos", channel: "sms", approvedAt: null });
  ownerId = (await insertUser(t.db, { role: "proprietaire" })).id;
  email = createFakeEmailProvider();
  sms = createFakeSmsProvider();
});

function messaging(mode = fixedSendMode()): MessagingDeps {
  return { db: t.db, email, sms, now: () => NOW, sendMode: mode };
}

let keyCounter = 0;

/** Message en attente de validation (modèle non pré-approuvé) et sa demande dans la file. */
async function pendingMessage(channel: "email" | "sms" = "email") {
  keyCounter += 1;
  const contact = await insertContact(t.db);
  const lead = await insertLead(t.db, contact.id, { source: "site" });
  const out = await sendTemplatedMessage(messaging(), {
    sentBy: "collecte",
    agent: "collecte",
    leadId: lead.id,
    contactId: contact.id,
    templateKey: "complement_infos",
    channel,
    variables: { prenom: "Marie", service: "Ménage fin de bail" },
    idempotencyKey: `${lead.id}:complement_infos:${channel}:${keyCounter}`,
    purpose: "reponse_demande",
  });
  expect(out.status).toBe("en_attente_validation");
  return { contact, lead, messageId: out.messageId, approvalId: out.approvalId as string };
}

/**
 * Demande de validation d'un autre type (phases suivantes), insérée directement. Par défaut une
 * réponse à un avis : un devis, lui, ne passe jamais par la décision générique (test dédié).
 */
async function otherApproval(values: Partial<typeof approvals.$inferInsert> = {}) {
  const [row] = await t.db
    .insert(approvals)
    .values({
      type: "reponse_avis",
      objectType: "review",
      objectId: `avis-${(keyCounter += 1)}`,
      summary: "Réponse à un avis à valider",
      preview: { content: "Réponse proposée" },
      proposedBy: "relances",
      ...values,
    })
    .returning();
  return row;
}

async function approvalRow(id: string) {
  const [row] = await t.db.select().from(approvals).where(eq(approvals.id, id));
  return row;
}

async function messageRow(id: string) {
  const [row] = await t.db.select().from(messages).where(eq(messages.id, id));
  return row;
}

async function decisionEvents(leadId: string) {
  const rows = await t.db.select().from(leadEvents).where(eq(leadEvents.leadId, leadId)).orderBy(asc(leadEvents.createdAt));
  return rows.filter((e) => e.type === APPROVAL_DECISION_EVENT_TYPE);
}

function nothingSent() {
  expect(email.calls).toBe(0);
  expect(sms.calls).toBe(0);
}

describe("decideApproval — valider", () => {
  it("enregistre la décision, son auteur et sa date, sans rien envoyer", async () => {
    const { approvalId, messageId, lead } = await pendingMessage();
    const before = await messageRow(messageId);

    const decided = await decideApproval(t.db, { approvalId, decision: "valide", userId: ownerId }, { now: DECIDED_AT });

    expect(decided).toMatchObject({ id: approvalId, status: "valide", decidedBy: ownerId, comment: null });
    expect(decided.decidedAt).toEqual(DECIDED_AT);
    expect(await approvalRow(approvalId)).toMatchObject({ status: "valide", decidedBy: ownerId });

    // Le message n'est ni modifié ni envoyé : l'envoi est fait par processApprovalDecision.
    const after = await messageRow(messageId);
    expect(after.status).toBe("en_attente_validation");
    expect(after.content).toBe(before.content);
    nothingSent();

    const events = await decisionEvents(lead.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorType: "humain", actorId: ownerId });
    expect(events[0].data).toEqual({
      approvalId,
      approvalType: "message",
      objectType: "message",
      objectId: messageId,
      decision: "valide",
      comment: null,
    });
  });

  it("garde le commentaire facultatif (espaces superflus retirés)", async () => {
    const { approvalId } = await pendingMessage();
    const decided = await decideApproval(t.db, { approvalId, decision: "valide", comment: "  Très bien.  ", userId: ownerId });
    expect(decided.comment).toBe("Très bien.");
  });

  it("ignore un texte modifié fourni avec « valide »", async () => {
    const { approvalId, messageId } = await pendingMessage();
    const before = await messageRow(messageId);
    const decided = await decideApproval(t.db, {
      approvalId,
      decision: "valide",
      editedContent: "Texte qui ne doit pas être pris en compte",
      editedSubject: "Objet ignoré",
      userId: ownerId,
    });
    expect(decided.preview).not.toHaveProperty("editedContent");
    const after = await messageRow(messageId);
    expect(after.content).toBe(before.content);
    expect(after.subject).toBe(before.subject);
  });
});

describe("decideApproval — refuser", () => {
  it("exige un motif non vide", async () => {
    const { approvalId, lead } = await pendingMessage();
    for (const comment of [undefined, null, "", "   \n "]) {
      const attempt = decideApproval(t.db, { approvalId, decision: "refuse", comment, userId: ownerId });
      await expect(attempt).rejects.toBeInstanceOf(ApprovalValidationError);
      await expect(attempt).rejects.toThrow("Un motif est obligatoire pour refuser.");
    }
    expect((await approvalRow(approvalId)).status).toBe("en_attente");
    expect(await decisionEvents(lead.id)).toHaveLength(0);
  });

  it("enregistre le refus et son motif ; le message n'est bloqué qu'au traitement", async () => {
    const { approvalId, messageId, lead } = await pendingMessage();
    const decided = await decideApproval(
      t.db,
      { approvalId, decision: "refuse", comment: "Le client a déjà été appelé.", userId: ownerId },
      { now: DECIDED_AT },
    );
    expect(decided).toMatchObject({ status: "refuse", comment: "Le client a déjà été appelé.", decidedBy: ownerId });
    expect((await messageRow(messageId)).status).toBe("en_attente_validation");
    nothingSent();
    const [event] = await decisionEvents(lead.id);
    expect(event.data).toMatchObject({ decision: "refuse", comment: "Le client a déjà été appelé." });
  });
});

describe("decideApproval — modifier", () => {
  it("exige le texte modifié", async () => {
    const { approvalId, messageId } = await pendingMessage();
    const before = await messageRow(messageId);
    for (const editedContent of [undefined, null, "", "  \n  "]) {
      const attempt = decideApproval(t.db, { approvalId, decision: "modifie", editedContent, userId: ownerId });
      await expect(attempt).rejects.toBeInstanceOf(ApprovalValidationError);
      await expect(attempt).rejects.toThrow("Le texte modifié est obligatoire pour valider avec modification.");
    }
    expect((await approvalRow(approvalId)).status).toBe("en_attente");
    expect((await messageRow(messageId)).content).toBe(before.content);
  });

  it("email : écrit le texte et l'objet corrigés dans le message, garde la proposition d'origine", async () => {
    const { approvalId, messageId } = await pendingMessage("email");
    const before = await messageRow(messageId);

    const decided = await decideApproval(
      t.db,
      {
        approvalId,
        decision: "modifie",
        editedContent: "Bonjour Marie,\r\nmerci de préciser la surface.  ",
        editedSubject: "  Votre demande :   une précision ",
        comment: "Ton plus direct",
        userId: ownerId,
      },
      { now: DECIDED_AT },
    );

    expect(decided).toMatchObject({ status: "modifie", comment: "Ton plus direct", decidedBy: ownerId });
    const after = await messageRow(messageId);
    expect(after.content).toBe("Bonjour Marie,\nmerci de préciser la surface.");
    expect(after.subject).toBe("Votre demande : une précision");
    expect(after.status).toBe("en_attente_validation");
    expect(after.updatedAt).toEqual(DECIDED_AT);

    // Aperçu : la proposition de l'agent est conservée, la version retenue est ajoutée.
    expect(decided.preview).toMatchObject({
      content: before.content,
      subject: before.subject,
      editedContent: "Bonjour Marie,\nmerci de préciser la surface.",
      editedSubject: "Votre demande : une précision",
    });
    nothingSent();
  });

  it("email sans objet corrigé : l'objet d'origine est conservé", async () => {
    const { approvalId, messageId } = await pendingMessage("email");
    const before = await messageRow(messageId);
    const decided = await decideApproval(t.db, { approvalId, decision: "modifie", editedContent: "Nouveau texte", userId: ownerId });
    const after = await messageRow(messageId);
    expect(after.content).toBe("Nouveau texte");
    expect(after.subject).toBe(before.subject);
    expect(decided.preview).not.toHaveProperty("editedSubject");
  });

  it("SMS : écrit le texte corrigé, un objet fourni est ignoré", async () => {
    const { approvalId, messageId } = await pendingMessage("sms");
    const decided = await decideApproval(t.db, {
      approvalId,
      decision: "modifie",
      editedContent: "Bonjour Marie, quelle est la surface ?",
      editedSubject: "Sans objet pour un SMS",
      userId: ownerId,
    });
    const after = await messageRow(messageId);
    expect(after.content).toBe("Bonjour Marie, quelle est la surface ?");
    expect(after.subject).toBeNull();
    expect(decided.preview).toMatchObject({ editedContent: "Bonjour Marie, quelle est la surface ?" });
    expect(decided.preview).not.toHaveProperty("editedSubject");
  });

  it("message qui n'attend plus de validation : refus, rien n'est écrit (transaction annulée)", async () => {
    const { approvalId, messageId, lead } = await pendingMessage();
    await t.db.update(messages).set({ status: "bloque", statusDetail: "opposition" }).where(eq(messages.id, messageId));
    const before = await messageRow(messageId);

    const attempt = decideApproval(t.db, { approvalId, decision: "modifie", editedContent: "Texte", userId: ownerId });
    await expect(attempt).rejects.toBeInstanceOf(ApprovalValidationError);
    await expect(attempt).rejects.toThrow("n'est plus en attente de validation");

    expect(await approvalRow(approvalId)).toMatchObject({ status: "en_attente", decidedBy: null, decidedAt: null });
    expect((await messageRow(messageId)).content).toBe(before.content);
    expect(await decisionEvents(lead.id)).toHaveLength(0);
  });

  it("autre type de validation : la version retenue est gardée dans l'aperçu, aucun message n'est touché", async () => {
    const approval = await otherApproval();
    const decided = await decideApproval(t.db, {
      approvalId: approval.id,
      decision: "modifie",
      editedContent: "Descriptif corrigé",
      editedSubject: "Titre corrigé",
      userId: ownerId,
    });
    expect(decided.status).toBe("modifie");
    expect(decided.preview).toEqual({
      content: "Réponse proposée",
      editedContent: "Descriptif corrigé",
      editedSubject: "Titre corrigé",
    });
    expect(await t.db.select().from(messages)).toHaveLength(0);
  });
});

describe("decideApproval — une seule décision", () => {
  it("refuse une seconde décision et garde la première", async () => {
    const { approvalId, lead } = await pendingMessage();
    await decideApproval(t.db, { approvalId, decision: "valide", comment: "OK", userId: ownerId }, { now: DECIDED_AT });

    const other = await insertUser(t.db, { role: "proprietaire" });
    const second = decideApproval(t.db, { approvalId, decision: "refuse", comment: "Trop tard", userId: other.id });
    await expect(second).rejects.toBeInstanceOf(ApprovalAlreadyDecidedError);
    await expect(second).rejects.toMatchObject({ approvalId, status: "valide" });
    await expect(second).rejects.toThrow("Cette demande de validation a déjà été traitée (validée).");

    const row = await approvalRow(approvalId);
    expect(row).toMatchObject({ status: "valide", comment: "OK", decidedBy: ownerId });
    expect(row.decidedAt).toEqual(DECIDED_AT);
    expect(await decisionEvents(lead.id)).toHaveLength(1);
  });

  it("deux décisions simultanées : une seule passe", async () => {
    const { approvalId, lead } = await pendingMessage();
    const results = await Promise.allSettled([
      decideApproval(t.db, { approvalId, decision: "valide", userId: ownerId }),
      decideApproval(t.db, { approvalId, decision: "refuse", comment: "Non", userId: ownerId }),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ApprovalAlreadyDecidedError);
    expect(await decisionEvents(lead.id)).toHaveLength(1);
    expect(["valide", "refuse"]).toContain((await approvalRow(approvalId)).status);
  });

  it("une validation annulée ne peut plus être tranchée", async () => {
    const { approvalId } = await pendingMessage();
    await t.db.update(approvals).set({ status: "annule" }).where(eq(approvals.id, approvalId));
    const attempt = decideApproval(t.db, { approvalId, decision: "valide", userId: ownerId });
    await expect(attempt).rejects.toBeInstanceOf(ApprovalAlreadyDecidedError);
    await expect(attempt).rejects.toMatchObject({ status: "annule" });
  });
});

describe("decideApproval — entrées refusées", () => {
  it("validation inconnue ou identifiant mal formé", async () => {
    await expect(decideApproval(t.db, { approvalId: UNKNOWN_ID, decision: "valide", userId: ownerId })).rejects.toBeInstanceOf(
      ApprovalNotFoundError,
    );
    await expect(decideApproval(t.db, { approvalId: "pas-un-uuid", decision: "valide", userId: ownerId })).rejects.toBeInstanceOf(
      ApprovalNotFoundError,
    );
  });

  it("utilisateur inconnu ou mal formé : rien n'est écrit", async () => {
    const { approvalId } = await pendingMessage();
    const unknown = decideApproval(t.db, { approvalId, decision: "valide", userId: UNKNOWN_ID });
    await expect(unknown).rejects.toBeInstanceOf(ApprovalValidationError);
    await expect(unknown).rejects.toThrow("Utilisateur inconnu");
    await expect(decideApproval(t.db, { approvalId, decision: "valide", userId: "moi" })).rejects.toBeInstanceOf(
      ApprovalValidationError,
    );
    expect((await approvalRow(approvalId)).status).toBe("en_attente");
  });

  it("décision inconnue, commentaire ou texte trop longs", async () => {
    const { approvalId } = await pendingMessage();
    const bad = decideApproval(t.db, { approvalId, decision: "annule" as never, userId: ownerId });
    await expect(bad).rejects.toBeInstanceOf(ApprovalValidationError);
    await expect(bad).rejects.toThrow("Décision inconnue");

    await expect(
      decideApproval(t.db, { approvalId, decision: "refuse", comment: "x".repeat(2001), userId: ownerId }),
    ).rejects.toThrow("Commentaire trop long");
    await expect(
      decideApproval(t.db, { approvalId, decision: "modifie", editedContent: "x".repeat(10_001), userId: ownerId }),
    ).rejects.toThrow("Texte modifié trop long");
    await expect(
      decideApproval(t.db, { approvalId, decision: "modifie", editedContent: "ok", editedSubject: "x".repeat(201), userId: ownerId }),
    ).rejects.toThrow("Objet trop long");
    expect((await approvalRow(approvalId)).status).toBe("en_attente");
  });

  it("validation sans demande associée : décidée, aucun événement d'historique", async () => {
    const approval = await otherApproval({ type: "pub", objectType: "ad", leadId: null });
    const decided = await decideApproval(t.db, { approvalId: approval.id, decision: "refuse", comment: "Visuel à revoir", userId: ownerId });
    expect(decided.status).toBe("refuse");
    expect(await t.db.select().from(leadEvents)).toHaveLength(0);
  });
});

describe("listApprovals / countPendingApprovals", () => {
  async function seedList() {
    const marie = await pendingMessage("email");
    const paul = await insertContact(t.db, { firstName: "Paul", email: "paul@exemple.fr", phone: "06 98 76 54 32" });
    const paulLead = await insertLead(t.db, paul.id, { service: "canape" });
    const quote = await otherApproval({ leadId: paulLead.id });
    const ad = await otherApproval({ type: "pub", objectType: "ad", leadId: null, summary: "Nouvelle variante de publicité" });
    // Dates de création explicites : l'ordre attendu ne dépend pas de la vitesse du test.
    await t.db.update(approvals).set({ createdAt: new Date("2026-11-09T08:00:00Z") }).where(eq(approvals.id, marie.approvalId));
    await t.db.update(approvals).set({ createdAt: new Date("2026-11-09T09:00:00Z") }).where(eq(approvals.id, quote.id));
    await t.db.update(approvals).set({ createdAt: new Date("2026-11-09T10:00:00Z") }).where(eq(approvals.id, ad.id));
    return { marie, quote, ad, paulLead };
  }

  it("liste de la plus récente à la plus ancienne, avec le prénom et le service de la demande", async () => {
    const { marie, quote, ad, paulLead } = await seedList();
    const items = await listApprovals(t.db);
    expect(items.map((i) => i.id)).toEqual([ad.id, quote.id, marie.approvalId]);

    expect(items[0]).toMatchObject({
      type: "pub",
      status: "en_attente",
      summary: "Nouvelle variante de publicité",
      leadId: null,
      leadFirstName: null,
      leadService: null,
      objectType: "ad",
      decidedAt: null,
      comment: null,
    });
    expect(items[1]).toMatchObject({ type: "reponse_avis", leadId: paulLead.id, leadFirstName: "Paul", leadService: "canape", proposedBy: "relances" });
    expect(items[2]).toMatchObject({
      type: "message",
      leadId: marie.lead.id,
      leadFirstName: "Marie",
      leadService: "fin_de_bail",
      proposedBy: "collecte",
      objectType: "message",
      objectId: marie.messageId,
    });
    expect(items[2].createdAt).toEqual(new Date("2026-11-09T08:00:00Z"));
    // Aperçu du message : texte proposé et destinataire masqué, jamais l'adresse en clair.
    expect(items[2].preview).toMatchObject({ channel: "email", templateKey: "complement_infos", recipientMasked: "m***@exemple.fr" });
    expect(JSON.stringify(items[2].preview)).not.toContain("marie.durand@exemple.fr");
    // Ni téléphone ni adresse dans les éléments de la liste.
    expect(Object.keys(items[2]).sort()).toEqual(
      [
        "comment",
        "createdAt",
        "decidedAt",
        "id",
        "leadFirstName",
        "leadId",
        "leadService",
        "objectId",
        "objectType",
        "preview",
        "proposedBy",
        "status",
        "summary",
        "type",
      ].sort(),
    );
  });

  it("filtre par statut et par type, et borne le nombre de lignes", async () => {
    const { marie, quote, ad } = await seedList();
    await decideApproval(t.db, { approvalId: quote.id, decision: "refuse", comment: "Prix à revoir", userId: ownerId }, { now: DECIDED_AT });

    expect((await listApprovals(t.db, { status: "en_attente" })).map((i) => i.id)).toEqual([ad.id, marie.approvalId]);
    const refused = await listApprovals(t.db, { status: "refuse" });
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatchObject({ id: quote.id, comment: "Prix à revoir" });
    expect(refused[0].decidedAt).toEqual(DECIDED_AT);

    expect((await listApprovals(t.db, { type: "message" })).map((i) => i.id)).toEqual([marie.approvalId]);
    expect(await listApprovals(t.db, { type: "budget" })).toEqual([]);
    expect(await listApprovals(t.db, { status: "en_attente", type: "reponse_avis" })).toEqual([]);
    expect((await listApprovals(t.db, { limit: 2 })).map((i) => i.id)).toEqual([ad.id, quote.id]);
  });

  it("refuse un filtre invalide", async () => {
    await expect(listApprovals(t.db, { status: "inconnu" as never })).rejects.toBeInstanceOf(ApprovalValidationError);
    await expect(listApprovals(t.db, { limit: 0 })).rejects.toBeInstanceOf(ApprovalValidationError);
    await expect(listApprovals(t.db, { limit: 501 })).rejects.toBeInstanceOf(ApprovalValidationError);
  });

  it("compte les demandes en attente", async () => {
    expect(await countPendingApprovals(t.db)).toBe(0);
    const { quote } = await seedList();
    expect(await countPendingApprovals(t.db)).toBe(3);
    await decideApproval(t.db, { approvalId: quote.id, decision: "valide", userId: ownerId });
    expect(await countPendingApprovals(t.db)).toBe(2);
  });

  it("fonctionne dans une transaction", async () => {
    await seedList();
    const result = await t.db.transaction(async (tx) => ({
      items: await listApprovals(tx, { limit: 1 }),
      pending: await countPendingApprovals(tx),
    }));
    expect(result.items).toHaveLength(1);
    expect(result.pending).toBe(3);
  });
});

describe("processApprovalDecision — messages", () => {
  function deps(mode = fixedSendMode()) {
    return { db: t.db, messaging: messaging(mode) };
  }

  it("validé : le message part une seule fois, avec la mention d'assistant automatique", async () => {
    const { approvalId, messageId } = await pendingMessage("email");
    await decideApproval(t.db, { approvalId, decision: "valide", userId: ownerId });

    expect(await processApprovalDecision(deps(), approvalId)).toEqual({ outcome: "envoye", messageId });
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0].to).toBe("marie.durand@exemple.fr");
    expect(email.sent[0].text.startsWith(PREFIX)).toBe(true);
    expect((await messageRow(messageId)).status).toBe("envoye");

    // Étape Inngest rejouée : même résultat, aucun second envoi.
    expect(await processApprovalDecision(deps(), approvalId)).toEqual({ outcome: "envoye", messageId });
    expect(email.calls).toBe(1);
  });

  it("modifié : c'est le texte corrigé qui part, mention et pied de page réimposés", async () => {
    const { approvalId, messageId } = await pendingMessage("email");
    await decideApproval(t.db, {
      approvalId,
      decision: "modifie",
      editedContent: "Bonjour Marie, pouvez-vous préciser la surface ?",
      editedSubject: "Une précision pour votre demande",
      userId: ownerId,
    });

    expect(await processApprovalDecision(deps(), approvalId)).toEqual({ outcome: "envoye", messageId });
    expect(email.sent).toHaveLength(1);
    const sent = email.sent[0];
    expect(sent.subject).toBe("Une précision pour votre demande");
    expect(sent.text.startsWith(`${PREFIX} : Bonjour Marie, pouvez-vous préciser la surface ?`)).toBe(true);
    expect(sent.text).toContain("/desinscription?t=");
  });

  it("SMS validé : envoyé au mobile", async () => {
    const { approvalId, messageId } = await pendingMessage("sms");
    await decideApproval(t.db, { approvalId, decision: "valide", userId: ownerId });
    expect(await processApprovalDecision(deps(), approvalId)).toEqual({ outcome: "envoye", messageId });
    expect(sms.sent).toHaveLength(1);
    expect(sms.sent[0].to).toBe("+33612345678");
    expect(sms.sent[0].text.startsWith(PREFIX)).toBe(true);
    expect(email.calls).toBe(0);
  });

  it("refusé : rien ne part, le message est bloqué « validation_refusee »", async () => {
    const { approvalId, messageId } = await pendingMessage("email");
    await decideApproval(t.db, { approvalId, decision: "refuse", comment: "Inutile", userId: ownerId });

    expect(await processApprovalDecision(deps(), approvalId)).toEqual({ outcome: "refuse", messageId });
    expect(await messageRow(messageId)).toMatchObject({ status: "bloque", statusDetail: "validation_refusee" });
    nothingSent();

    expect(await processApprovalDecision(deps(), approvalId)).toEqual({ outcome: "refuse", messageId });
    nothingSent();
  });

  it("validation annulée : traitée comme un refus", async () => {
    const { approvalId, messageId } = await pendingMessage("email");
    await t.db.update(approvals).set({ status: "annule" }).where(eq(approvals.id, approvalId));
    expect(await processApprovalDecision(deps(), approvalId)).toEqual({ outcome: "refuse", messageId });
    expect(await messageRow(messageId)).toMatchObject({ status: "bloque", statusDetail: "validation_refusee" });
    nothingSent();
  });

  it("revérifie l'opposition : la personne s'est désinscrite avant la décision", async () => {
    const { approvalId, messageId } = await pendingMessage("sms");
    await addOptOut(t.db, { kind: "phone", value: "06 12 34 56 78", source: "lien_desinscription" });
    await decideApproval(t.db, { approvalId, decision: "valide", userId: ownerId });

    expect(await processApprovalDecision(deps(), approvalId)).toEqual({ outcome: "bloque", messageId });
    expect(await messageRow(messageId)).toMatchObject({ status: "bloque", statusDetail: "opposition" });
    nothingSent();
  });

  it("revérifie l'opposition enregistrée sur l'autre canal (email désinscrit, SMS validé)", async () => {
    const { approvalId, messageId } = await pendingMessage("sms");
    await decideApproval(t.db, { approvalId, decision: "valide", userId: ownerId });
    await addOptOut(t.db, { kind: "email", value: "marie.durand@exemple.fr", source: "lien_desinscription" });

    expect(await processApprovalDecision(deps(), approvalId)).toEqual({ outcome: "bloque", messageId });
    nothingSent();
  });

  it("respecte le mode simulation : rien ne part", async () => {
    const { approvalId, messageId } = await pendingMessage("email");
    await decideApproval(t.db, { approvalId, decision: "valide", userId: ownerId });

    expect(await processApprovalDecision(deps(fixedSendMode({ simulation: true })), approvalId)).toEqual({
      outcome: "simule",
      messageId,
    });
    expect((await messageRow(messageId)).status).toBe("simule");
    nothingSent();
  });

  it("respecte la simulation globale des réglages (activée par défaut)", async () => {
    const { approvalId, messageId } = await pendingMessage("email");
    await decideApproval(t.db, { approvalId, decision: "valide", userId: ownerId });

    // Sans résolveur injecté : c'est le réglage `agents` de la base qui décide.
    const realMode = { db: t.db, messaging: { db: t.db, email, sms, now: () => NOW } };
    expect(await processApprovalDecision(realMode, approvalId)).toEqual({ outcome: "simule", messageId });
    nothingSent();
  });

  it("échec du fournisseur : l'erreur remonte pour être rejouée, puis l'envoi aboutit une seule fois", async () => {
    const { approvalId, messageId } = await pendingMessage("email");
    await decideApproval(t.db, { approvalId, decision: "valide", userId: ownerId });

    email.failNext(1);
    await expect(processApprovalDecision(deps(), approvalId)).rejects.toBeInstanceOf(MessageSendError);
    expect((await messageRow(messageId)).status).toBe("echec");

    expect(await processApprovalDecision(deps(), approvalId)).toEqual({ outcome: "envoye", messageId });
    expect(email.sent).toHaveLength(1);
  });

  it("envoi déjà pris en charge par une autre exécution : erreur pour nouvelle tentative, pas de double envoi", async () => {
    const { approvalId, messageId } = await pendingMessage("email");
    await decideApproval(t.db, { approvalId, decision: "valide", userId: ownerId });
    await t.db.update(messages).set({ status: "en_file", updatedAt: NOW }).where(eq(messages.id, messageId));

    const attempt = processApprovalDecision(deps(), approvalId);
    await expect(attempt).rejects.toBeInstanceOf(ApprovalProcessingPendingError);
    await expect(attempt).rejects.toMatchObject({ approvalId, messageId, messageStatus: "en_file" });
    nothingSent();
  });

  it("validation encore en attente : ignorée, rien ne part", async () => {
    const { approvalId, messageId } = await pendingMessage("email");
    expect(await processApprovalDecision(deps(), approvalId)).toEqual({ outcome: "ignore" });
    expect((await messageRow(messageId)).status).toBe("en_attente_validation");
    nothingSent();
  });

  it("message supprimé entre-temps : ignorée", async () => {
    const { approvalId, messageId } = await pendingMessage("email");
    await decideApproval(t.db, { approvalId, decision: "valide", userId: ownerId });
    await t.db.delete(messages).where(eq(messages.id, messageId));
    expect(await processApprovalDecision(deps(), approvalId)).toEqual({ outcome: "ignore" });
    nothingSent();
  });

  it("validation inconnue ou identifiant mal formé", async () => {
    await expect(processApprovalDecision(deps(), UNKNOWN_ID)).rejects.toBeInstanceOf(ApprovalNotFoundError);
    await expect(processApprovalDecision(deps(), "pas-un-uuid")).rejects.toBeInstanceOf(ApprovalNotFoundError);
  });

  it("validation de message sans message associé : erreur explicite", async () => {
    const broken = await otherApproval({ type: "message", objectType: "message", objectId: "pas-un-uuid", status: "valide" });
    await expect(processApprovalDecision(deps(), broken.id)).rejects.toBeInstanceOf(ApprovalValidationError);
  });
});

describe("decideApproval — devis", () => {
  it("un devis ne se valide jamais par la décision générique (ni valider, ni modifier, ni refuser)", async () => {
    const approval = await otherApproval({ type: "devis", objectType: "quote", proposedBy: "devis" });
    for (const decision of ["valide", "modifie", "refuse"] as const) {
      await expect(
        decideApproval(t.db, { approvalId: approval.id, decision, comment: "motif", editedContent: "texte", userId: ownerId }),
      ).rejects.toThrow("page de validation");
    }
    expect(await approvalRow(approval.id)).toMatchObject({ status: "en_attente", decidedBy: null });
  });
});

describe("processApprovalDecision — autres types (phases suivantes)", () => {
  it("ignore les validations qui ne sont pas des messages, quelle que soit la décision", async () => {
    const deps = { db: t.db, messaging: messaging() };
    for (const [type, objectType] of [
      ["pub", "ad"],
      ["budget", "budget"],
      ["email_prospection", "prospect"],
      ["reponse_avis", "review"],
    ] as const) {
      const approval = await otherApproval({ type, objectType });
      expect(await processApprovalDecision(deps, approval.id)).toEqual({ outcome: "ignore" });
      await decideApproval(t.db, { approvalId: approval.id, decision: "valide", userId: ownerId });
      expect(await processApprovalDecision(deps, approval.id)).toEqual({ outcome: "ignore" });
    }
    nothingSent();
  });
});
