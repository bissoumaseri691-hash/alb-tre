/**
 * Réponses aux emails de prospection lues dans la boîte de la société : réponse rattachée
 * (relances arrêtées), réponse automatique (relances maintenues), email non distribué.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { approvals, contacts, leadEvents, leads, messages, type Lead } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { setSetting, SETTINGS_DEFAULTS } from "@/lib/settings";
import { handleProspectReplies } from "@/agents/veille/functions";
import type { StepTools } from "@/inngest/steps";
import {
  AUTO_REPLY_EVENT_TYPE,
  BOUNCE_EVENT_TYPE,
  parseInboundMail,
  recordProspectReplies,
  REPLY_EVENT_TYPE,
  stripQuoted,
  type InboundMail,
  type MailboxReader,
} from "@/lib/veille/replies";

const NOW = new Date("2026-12-15T10:00:00Z");
const SENT_ID = "<5f0c1d2e3a4b5c6d7e8f901234567890@albatre-exemple.fr>";
const PROSPECT = "contact@pharmacie-exemple.fr";

let t: TestDb;
let lead: Lead;
let firstEmailId: string;

beforeAll(async () => {
  t = await createTestDb();
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  for (const table of [leadEvents, messages, approvals, leads, contacts]) await t.db.delete(table);
  const [contact] = await t.db.insert(contacts).values({ type: "pro", companyName: "PHARMACIE EXEMPLE", email: PROSPECT, emailNormalized: PROSPECT }).returning();
  [lead] = await t.db
    .insert(leads)
    .values({ contactId: contact.id, source: "veille_sirene", sourceRef: "95555555500011", status: "qualifie", segment: "bureaux_commerces", service: "vitres_professionnels" })
    .returning();
  const [first] = await t.db
    .insert(messages)
    .values({
      leadId: lead.id,
      contactId: contact.id,
      direction: "sortant",
      channel: "email",
      templateKey: "prospection_entreprise",
      recipient: PROSPECT,
      subject: "Vitres de vos locaux",
      content: "Bonjour,",
      status: "envoye",
      providerId: SENT_ID,
      idempotencyKey: `prospection:${lead.id}`,
      sentAt: new Date("2026-12-14T08:30:00Z"),
    })
    .returning();
  firstEmailId = first.id;
});

/** Relance préparée, en attente de validation. */
async function pendingFollowUp(): Promise<{ messageId: string; approvalId: string }> {
  const [approval] = await t.db
    .insert(approvals)
    .values({ type: "email_prospection", objectType: "message", objectId: "relance", leadId: lead.id, summary: "Relance", proposedBy: "veille" })
    .returning();
  const [msg] = await t.db
    .insert(messages)
    .values({
      leadId: lead.id,
      contactId: lead.contactId,
      direction: "sortant",
      channel: "email",
      templateKey: "prospection_relance",
      recipient: PROSPECT,
      subject: "Vitres de vos locaux",
      content: "Je reviens vers vous",
      status: "en_attente_validation",
      idempotencyKey: `prospection:${lead.id}:relance`,
      approvalId: approval.id,
    })
    .returning();
  return { messageId: msg.id, approvalId: approval.id };
}

const mail = (o: Partial<InboundMail> = {}): InboundMail => ({
  messageId: "<reponse-1@pharmacie-exemple.fr>",
  inReplyTo: [SENT_ID],
  from: PROSPECT,
  subject: "Re: Vitres de vos locaux",
  date: new Date("2026-12-15T09:12:00Z"),
  text: "Bonjour, oui, passez jeudi matin.",
  auto: false,
  bounce: null,
  ...o,
});

const reader = (...mails: InboundMail[]): MailboxReader & { since: Date[] } => {
  const since: Date[] = [];
  return {
    since,
    async recent(s) {
      since.push(s);
      return mails;
    },
  };
};

const run = (r: MailboxReader) => recordProspectReplies({ db: t.db, reader: r, now: () => NOW, ownAddress: "devis@albatre-exemple.fr" });

const eventsOf = async (type: string) => t.db.select().from(leadEvents).where(and(eq(leadEvents.leadId, lead.id), eq(leadEvents.type, type)));

describe("lecture d'un email brut", () => {
  it("réponse : conversation, expéditeur, texte sans la partie citée", async () => {
    const raw = [
      "From: Pharmacie Exemple <Contact@Pharmacie-Exemple.fr>",
      "To: devis@albatre-exemple.fr",
      "Subject: Re: Vitres de vos locaux",
      "Date: Tue, 15 Dec 2026 10:12:00 +0100",
      "Message-ID: <reponse-1@pharmacie-exemple.fr>",
      `In-Reply-To: ${SENT_ID}`,
      `References: ${SENT_ID}`,
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Bonjour,",
      "Oui, passez jeudi matin avant l'ouverture.",
      "",
      "Le lun. 14 déc. 2026 à 09:30, Albâtre <devis@albatre-exemple.fr> a écrit :",
      "> Bonjour,",
      "> Votre établissement est près de chez nous",
    ].join("\r\n");
    const parsed = await parseInboundMail(raw);
    expect(parsed).toMatchObject({ messageId: "<reponse-1@pharmacie-exemple.fr>", inReplyTo: [SENT_ID], from: PROSPECT, auto: false, bounce: null });
    expect(parsed.text).toBe("Bonjour,\nOui, passez jeudi matin avant l'ouverture.");
  });

  it("réponse automatique (RFC 3834) et avis de non-distribution", async () => {
    const auto = await parseInboundMail(["From: contact@pharmacie-exemple.fr", "Subject: Absence du bureau", "Auto-Submitted: auto-replied", `In-Reply-To: ${SENT_ID}`, "", "Je suis absente jusqu'au 4 janvier."].join("\r\n"));
    expect(auto.auto).toBe(true);
    const bounce = await parseInboundMail(
      [
        "From: Mail Delivery System <MAILER-DAEMON@mx.ionos.fr>",
        "Subject: Mail delivery failed",
        'Content-Type: multipart/report; report-type=delivery-status; boundary="b"',
        "",
        "--b",
        "Content-Type: text/plain",
        "",
        "Delivery failed.",
        "--b",
        "Content-Type: message/delivery-status",
        "",
        "Final-Recipient: rfc822; Contact@Pharmacie-Exemple.fr",
        "Action: failed",
        "--b",
        "Content-Type: text/rfc822-headers",
        "",
        `Message-ID: ${SENT_ID}`,
        "--b--",
      ].join("\r\n"),
    );
    expect(bounce.auto).toBe(false);
    expect(bounce.bounce?.recipients).toEqual([PROSPECT]);
    expect(bounce.bounce?.quotedIds).toContain(SENT_ID);
  });

  it("partie citée : « On … wrote: », « De : », lignes « > », message d'origine", () => {
    expect(stripQuoted("Merci\n\nOn Mon, Dec 14 2026, Albâtre wrote:\n> ok")).toBe("Merci");
    expect(stripQuoted("D'accord\nDe : Albâtre <devis@albatre-exemple.fr>\nEnvoyé : lundi")).toBe("D'accord");
    expect(stripQuoted("Oui\n-----Original Message-----\nBonjour")).toBe("Oui");
  });
});

describe("rattachement aux prospects", () => {
  it("réponse : message entrant sur la fiche, historique, relance en attente annulée ; jamais deux fois", async () => {
    const pending = await pendingFollowUp();
    const r = reader(mail());
    expect(await run(r)).toEqual({ lus: 1, reponses: 1, automatiques: 0, nonDistribues: 0 });
    // Fenêtre relue : trois jours.
    expect(r.since[0]).toEqual(new Date("2026-12-12T10:00:00Z"));

    const inbound = await t.db.select().from(messages).where(and(eq(messages.leadId, lead.id), eq(messages.direction, "entrant")));
    expect(inbound).toHaveLength(1);
    expect(inbound[0]).toMatchObject({ channel: "email", status: "recu", recipient: PROSPECT, subject: "Re: Vitres de vos locaux", content: "Bonjour, oui, passez jeudi matin." });

    const [relance] = await t.db.select().from(messages).where(eq(messages.id, pending.messageId));
    expect(relance).toMatchObject({ status: "bloque", statusDetail: "Le prospect a répondu : relance annulée." });
    const [approval] = await t.db.select().from(approvals).where(eq(approvals.id, pending.approvalId));
    expect(approval.status).toBe("annule");
    expect(await eventsOf(REPLY_EVENT_TYPE)).toHaveLength(1);

    // Passage suivant : même email relu, rien de plus.
    expect(await run(reader(mail()))).toMatchObject({ reponses: 0 });
    expect(await t.db.select().from(messages).where(eq(messages.direction, "entrant"))).toHaveLength(1);
  });

  it("réponse sans conversation (nouvel email du prospect) : rattachée par son adresse", async () => {
    expect(await run(reader(mail({ inReplyTo: [], messageId: "<nouveau@pharmacie-exemple.fr>" })))).toMatchObject({ reponses: 1 });
  });

  it("réponse automatique : notée dans l'historique, aucun message entrant (les relances continuent)", async () => {
    const pending = await pendingFollowUp();
    expect(await run(reader(mail({ auto: true, subject: "Absence" })))).toMatchObject({ automatiques: 1, reponses: 0 });
    expect(await run(reader(mail({ auto: true, subject: "Absence" })))).toMatchObject({ automatiques: 0 });
    expect(await eventsOf(AUTO_REPLY_EVENT_TYPE)).toHaveLength(1);
    expect(await t.db.select().from(messages).where(eq(messages.direction, "entrant"))).toHaveLength(0);
    const [relance] = await t.db.select().from(messages).where(eq(messages.id, pending.messageId));
    expect(relance.status).toBe("en_attente_validation");
  });

  it("non distribué : le premier email passe en échec (les relances s'arrêtent)", async () => {
    const bounce = mail({ from: "mailer-daemon@mx.ionos.fr", inReplyTo: [], messageId: "<dsn-1@mx.ionos.fr>", bounce: { recipients: [PROSPECT], quotedIds: [SENT_ID] } });
    expect(await run(reader(bounce))).toMatchObject({ nonDistribues: 1 });
    expect(await run(reader(bounce))).toMatchObject({ nonDistribues: 0 });
    const [first] = await t.db.select().from(messages).where(eq(messages.id, firstEmailId));
    expect(first.status).toBe("echec");
    expect(await eventsOf(BOUNCE_EVENT_TYPE)).toHaveLength(1);
  });

  it("ignorés : emails sans rapport, de la boîte elle-même, du dirigeant qui répond à sa copie ; rien à lire sans email de prospection parti", async () => {
    await setSetting(t.db, "veille", { ...SETTINGS_DEFAULTS.veille, copieProspection: "Dirigeant@Exemple.fr" }, null);
    const other = mail({ from: "client@exemple.fr", inReplyTo: ["<autre@exemple.fr>"], messageId: "<autre-2@exemple.fr>" });
    const own = mail({ from: "devis@albatre-exemple.fr", messageId: "<copie@albatre-exemple.fr>" });
    // Le dirigeant répond à la copie cachée : même conversation, mais ce n'est pas le prospect.
    const fromCopy = mail({ from: "dirigeant@exemple.fr", messageId: "<re-copie@exemple.fr>" });
    expect(await run(reader(other, own, fromCopy))).toEqual({ lus: 3, reponses: 0, automatiques: 0, nonDistribues: 0 });
    await setSetting(t.db, "veille", SETTINGS_DEFAULTS.veille, null);

    await t.db.delete(messages);
    const r = reader(mail());
    expect(await run(r)).toEqual({ lus: 0, reponses: 0, automatiques: 0, nonDistribues: 0 });
    expect(r.since).toHaveLength(0);
  });

  it("fonction planifiée : sans IMAP_HOST, rien n'est lu", async () => {
    const step: StepTools = { run: async (_id, fn) => fn(), sleepUntil: async () => {}, sendEvent: async () => {} };
    const r = reader(mail());
    expect(await handleProspectReplies({ step, configured: false, deps: { db: t.db, reader: r, now: () => NOW, ownAddress: null } })).toEqual({ statut: "non_branche" });
    expect(r.since).toHaveLength(0);
    expect(await handleProspectReplies({ step, configured: true, deps: { db: t.db, reader: r, now: () => NOW, ownAddress: null } })).toMatchObject({ statut: "ok", reponses: 1 });
  });
});
