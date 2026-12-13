/**
 * Phase 5b-2 — prospection B2B par email : brouillon préparé depuis l'écran Veille, toujours
 * validé dans « À valider », envoyé par la boîte de la société (SMTP), jamais par Resend.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { approvals, contacts, leadEvents, leads, messages, optOuts, templates, type Lead } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { decideApproval, listApprovals, processApprovalDecision } from "@/lib/approvals";
import { insertUser } from "@/lib/crm/test-fixtures";
import { toApprovalCard } from "@/lib/dashboard/approvals";
import { decideTemplate } from "@/lib/dashboard/settings";
import {
  addOptOut,
  createFakeEmailProvider,
  createFakeSmsProvider,
  seedDefaultTemplates,
  type FakeEmailProvider,
  type MessagingDeps,
} from "@/lib/messaging";
import { resetEnvCache, testEnvValues } from "@/lib/messaging/test-fixtures";
import { getSetting, setSetting, SETTINGS_DEFAULTS } from "@/lib/settings";
import {
  PROSPECTION_EVENT_TYPE,
  ProspectionError,
  countProspectionEmailsToday,
  prepareProspectEmail,
  prospectionDraftFor,
  type ProspectionDeps,
} from "@/lib/veille/prospection";

const NOW = new Date("2026-12-14T09:00:00Z");
const APP_URL = "https://app.exemple.fr";

let t: TestDb;
let resend: FakeEmailProvider;
let smtp: FakeEmailProvider;
let owner: { id: string; fullName: string | null };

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
  await setSetting(t.db, "agents", { ...SETTINGS_DEFAULTS.agents, simulationGlobale: false }, null);
  await setSetting(t.db, "veille", { ...SETTINGS_DEFAULTS.veille, emailsProspectionParJour: 20 }, null);
  resend = createFakeEmailProvider();
  smtp = createFakeEmailProvider();
  const user = await insertUser(t.db, { role: "proprietaire", fullName: "Camille Martin" });
  owner = { id: user.id, fullName: user.fullName };
});

function messaging(overrides: Partial<MessagingDeps> = {}): MessagingDeps {
  return { db: t.db, email: resend, sms: createFakeSmsProvider(), prospectionEmail: smtp, now: () => NOW, ...overrides };
}

function deps(overrides: Partial<ProspectionDeps> = {}, messagingOverrides: Partial<MessagingDeps> = {}): ProspectionDeps {
  return { messaging: messaging(messagingOverrides), appUrl: APP_URL, mailboxReady: true, ...overrides };
}

let refCounter = 0;

async function prospect(source: "veille_rnic" | "veille_bodacc" | "veille_boamp" = "veille_rnic", company = "CABINET EXEMPLE IMMOBILIER"): Promise<Lead> {
  refCounter += 1;
  const [contact] = await t.db.insert(contacts).values({ type: "pro", companyName: company, siret: source === "veille_boamp" ? null : "123456789" }).returning();
  const veille =
    source === "veille_rnic"
      ? { source, name: company, coproCount: 12, lots: 340, buildings: [{ name: "RESIDENCE LES TILLEULS", address: "3 allée des Tilleuls 77000 Melun" }] }
      : source === "veille_bodacc"
        ? { source, name: company, city: "Melun", activity: "Boulangerie" }
        : { source, buyer: company, subject: "Nettoyage des vitres" };
  const [lead] = await t.db
    .insert(leads)
    .values({
      contactId: contact.id,
      source,
      sourceRef: `ref-${refCounter}`,
      status: "nouveau",
      segment: source === "veille_rnic" ? "copropriete" : "bureaux_commerces",
      service: source === "veille_rnic" ? "vitres_copropriete" : "vitres_professionnels",
      city: source === "veille_boamp" ? null : "Melun",
      rawPayload: { veille },
    })
    .returning();
  return lead;
}

async function prepare(lead: Lead, email = "contact@cabinet-exemple.fr", d: ProspectionDeps = deps()) {
  return prepareProspectEmail(d, { leadId: lead.id, email, user: owner });
}

async function messageOf(id: string) {
  const [row] = await t.db.select().from(messages).where(eq(messages.id, id));
  return row;
}

describe("préparer un email depuis l'écran Veille", () => {
  it("syndic : brouillon dans « À valider », adresse sur la fiche, prospect au pipeline, rien n'est parti", async () => {
    const lead = await prospect();
    const out = await prepare(lead, " Contact@Cabinet-Exemple.fr ");

    const [approval] = await t.db.select().from(approvals).where(eq(approvals.id, out.approvalId));
    expect(approval).toMatchObject({ type: "email_prospection", status: "en_attente", leadId: lead.id, proposedBy: owner.id });
    expect(approval.summary).toContain("CABINET EXEMPLE IMMOBILIER");

    const msg = await messageOf(out.messageId);
    expect(msg).toMatchObject({ status: "en_attente_validation", channel: "email", templateKey: "prospection_syndic", recipient: "contact@cabinet-exemple.fr" });
    expect(msg.subject).toBe("Vitres des parties communes");
    // Email de personne à personne : pas de mention « Assistant automatique » (décision du dirigeant).
    expect(msg.content.startsWith("Bonjour,")).toBe(true);
    expect(msg.content).not.toContain("Assistant automatique");
    expect(msg.content).toContain("Votre cabinet gère plusieurs copropriétés près de chez nous, dont « Residence les Tilleuls ».");
    expect(msg.content).not.toContain("12 copropriétés");
    expect(msg.content).toContain("Bien cordialement,\n\nCamille Martin\nAlbâtre\n");
    expect(msg.content).toContain(`\n${APP_URL}\n`);
    // Pied de page : information RGPD (source, droits) et désinscription.
    expect(msg.content).toContain("source publique");
    expect(msg.content).toContain(`${APP_URL}/confidentialite`);
    expect(msg.content).toContain(`${APP_URL}/desinscription?t=`);
    // Ni prix, ni rue d'un immeuble.
    expect(msg.content).not.toMatch(/€|\d+,\d{2}/);
    expect(msg.content).not.toContain("allée des Tilleuls");

    const [contact] = await t.db.select().from(contacts).where(eq(contacts.id, lead.contactId));
    expect(contact.emailNormalized).toBe("contact@cabinet-exemple.fr");
    const [after] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
    expect(after).toMatchObject({ status: "qualifie", assignedTo: owner.id });
    const events = await t.db.select().from(leadEvents).where(and(eq(leadEvents.leadId, lead.id), eq(leadEvents.type, PROSPECTION_EVENT_TYPE)));
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0].data)).not.toContain("cabinet-exemple.fr");

    expect(smtp.calls).toBe(0);
    expect(resend.calls).toBe(0);
    expect(out.simulation).toBe(false);
  });

  it("société nouvelle (BODACC) : modèle « société » et accroche sur son installation", async () => {
    const lead = await prospect("veille_bodacc", "BOULANGERIE DU CENTRE");
    const out = await prepare(lead, "bonjour@boulangerie-centre.fr");
    const msg = await messageOf(out.messageId);
    expect(msg.templateKey).toBe("prospection_entreprise");
    expect(msg.content).toContain("J'ai vu passer l'installation de Boulangerie du Centre à Melun. Bienvenue, et bon démarrage !");
    expect(msg.subject).toBe("Vitres de vos locaux");
  });

  it("toujours validé un par un, même si le modèle a été approuvé en base", async () => {
    await seedDefaultTemplates(t.db, ["prospection_syndic"]);
    await t.db.update(templates).set({ approvedAt: NOW }).where(eq(templates.key, "prospection_syndic"));
    const out = await prepare(await prospect());
    expect((await messageOf(out.messageId)).status).toBe("en_attente_validation");
    expect(smtp.calls + resend.calls).toBe(0);
  });

  it("le modèle de prospection ne peut pas être pré-approuvé dans Réglages > Modèles", async () => {
    await seedDefaultTemplates(t.db, ["prospection_syndic"]);
    const [row] = await t.db.select().from(templates).where(eq(templates.key, "prospection_syndic"));
    const form = new FormData();
    form.set("id", row.id);
    form.set("seen", row.updatedAt.toISOString());
    form.set("decision", "approuver");
    const res = await decideTemplate(t.db, { id: owner.id, role: "proprietaire" }, form, NOW);
    expect(res.ok).toBe(false);
    const [after] = await t.db.select().from(templates).where(eq(templates.id, row.id));
    expect(after.approvedAt).toBeNull();
  });

  it("refuse un marché public : on répond sur la plateforme de l'acheteur", async () => {
    const lead = await prospect("veille_boamp", "HOTEL DE VILLE");
    await expect(prepare(lead, "marches@ville-exemple.fr")).rejects.toThrow("plateforme de l'acheteur");
    expect(await t.db.select().from(messages)).toHaveLength(0);
  });

  it("refuse une adresse inscrite sur la liste d'opposition : rien n'est écrit", async () => {
    await addOptOut(t.db, { kind: "email", value: "contact@cabinet-exemple.fr", source: "lien_desinscription" });
    const lead = await prospect();
    await expect(prepare(lead)).rejects.toThrow("ne plus recevoir");
    const [contact] = await t.db.select().from(contacts).where(eq(contacts.id, lead.contactId));
    expect(contact.email).toBeNull();
    const [after] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
    expect(after.status).toBe("nouveau");
    expect(await t.db.select().from(messages)).toHaveLength(0);
  });

  it("refuse une adresse invalide, ou déjà portée par une autre fiche", async () => {
    await expect(prepare(await prospect(), "pas-une-adresse")).rejects.toThrow("invalide");
    await t.db.insert(contacts).values({ type: "particulier", firstName: "Paul", email: "paul@exemple.fr", emailNormalized: "paul@exemple.fr" });
    await expect(prepare(await prospect(), "paul@exemple.fr")).rejects.toThrow("autre fiche");
  });

  it("un seul email par prospect", async () => {
    const lead = await prospect();
    await prepare(lead);
    await expect(prepare(lead, "autre@cabinet-exemple.fr")).rejects.toBeInstanceOf(ProspectionError);
    expect(await t.db.select().from(messages)).toHaveLength(1);
  });

  it("plafond du jour (Réglages > Veille B2B) ; 0 coupe la prospection par email", async () => {
    await setSetting(t.db, "veille", { ...(await getSetting(t.db, "veille")), emailsProspectionParJour: 1 }, null);
    await prepare(await prospect(), "a@cabinet-a.fr");
    expect(await countProspectionEmailsToday(t.db, NOW, "Europe/Paris")).toBe(1);
    await expect(prepare(await prospect(), "b@cabinet-b.fr")).rejects.toThrow("Plafond du jour atteint (1");
    // Le lendemain, le compteur repart de zéro.
    const tomorrow = new Date(NOW.getTime() + 86_400_000);
    await expect(prepare(await prospect(), "c@cabinet-c.fr", deps({}, { now: () => tomorrow }))).resolves.toBeTruthy();

    await setSetting(t.db, "veille", { ...(await getSetting(t.db, "veille")), emailsProspectionParJour: 0 }, null);
    await expect(prepare(await prospect(), "d@cabinet-d.fr")).rejects.toThrow("coupée");
  });

  it("boîte d'envoi non branchée : refus, sauf en simulation générale (rien ne partira)", async () => {
    await expect(prepare(await prospect(), "a@cabinet-a.fr", deps({ mailboxReady: false }))).rejects.toThrow("pas encore branchée");
    await setSetting(t.db, "agents", { ...(await getSetting(t.db, "agents")), simulationGlobale: true }, null);
    const out = await prepare(await prospect(), "b@cabinet-b.fr", deps({ mailboxReady: false }));
    expect(out.simulation).toBe(true);
  });
});

describe("après la décision dans « À valider »", () => {
  async function decideAndProcess(approvalId: string, decision: "valide" | "modifie" | "refuse", extra: { editedContent?: string; comment?: string } = {}, m = messaging()) {
    await decideApproval(t.db, { approvalId, decision, userId: owner.id, ...extra }, { now: NOW });
    return processApprovalDecision({ db: t.db, messaging: m }, approvalId);
  }

  it("validé : part par la boîte de la société (SMTP), jamais par Resend, avec la désinscription en un clic", async () => {
    const out = await prepare(await prospect());
    const result = await decideAndProcess(out.approvalId, "valide");
    expect(result.outcome).toBe("envoye");
    expect(resend.calls).toBe(0);
    expect(smtp.sent).toHaveLength(1);
    const sent = smtp.sent[0];
    expect(sent.to).toBe("contact@cabinet-exemple.fr");
    expect(sent.subject).toBe("Vitres des parties communes");
    expect(sent.headers?.["List-Unsubscribe"]).toContain(`${APP_URL}/desinscription/un-clic?t=`);
    expect(sent.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    // Les réponses reviennent dans la boîte d'envoi elle-même.
    expect(sent.replyTo).toBeUndefined();
    // Version mise en page jointe au texte : une lettre, liens système en clair, le logo pour seule image.
    expect(sent.html).toContain("Vitres des parties communes");
    expect(sent.html?.match(/<img /g)).toHaveLength(1);
    expect(sent.html).not.toContain("<h1");
    expect(sent.html).toContain(`href="${APP_URL}/desinscription?t=`);
    expect(sent.html).toContain(`href="${APP_URL}/confidentialite"`);
    expect(sent.html).not.toContain("Assistant automatique");
    // Logo de la société (image hébergée sur le site), texte alternatif lisible si l'image est bloquée.
    expect(sent.html).toContain(`src="${APP_URL}/email/logo-albatre.png"`);
    expect(sent.html).toContain('alt="Albâtre"');
    expect(sent.html).not.toMatch(/<script/i);
    expect((await messageOf(out.messageId)).status).toBe("envoye");

    // Rejouée, la décision ne renvoie rien.
    await processApprovalDecision({ db: t.db, messaging: messaging() }, out.approvalId);
    expect(smtp.sent).toHaveLength(1);
  });

  it("copie cachée au dirigeant (Réglages > Veille B2B)", async () => {
    await setSetting(t.db, "veille", { ...SETTINGS_DEFAULTS.veille, copieProspection: "dirigeant@exemple.fr" }, null);
    const out = await prepare(await prospect());
    expect((await decideAndProcess(out.approvalId, "valide")).outcome).toBe("envoye");
    expect(smtp.sent[0]).toMatchObject({ to: "contact@cabinet-exemple.fr", bcc: "dirigeant@exemple.fr" });
  });

  it("modifié : le texte corrigé part tel quel, information RGPD et désinscription réimposées", async () => {
    const out = await prepare(await prospect());
    await decideAndProcess(out.approvalId, "modifie", { editedContent: "Bonjour, je passe à Melun la semaine prochaine." });
    const text = smtp.sent[0].text;
    expect(text.startsWith("Bonjour, je passe à Melun la semaine prochaine.")).toBe(true);
    expect(text).not.toContain("Assistant automatique");
    expect(text).toContain(`${APP_URL}/desinscription?t=`);
    expect(text).toContain(`${APP_URL}/confidentialite`);
  });

  it("refusé : rien ne part", async () => {
    const out = await prepare(await prospect());
    const result = await decideAndProcess(out.approvalId, "refuse", { comment: "Pas maintenant" });
    expect(result.outcome).toBe("refuse");
    expect(smtp.calls + resend.calls).toBe(0);
  });

  it("désinscrit entre la préparation et la validation : bloqué, rien ne part", async () => {
    const out = await prepare(await prospect());
    await addOptOut(t.db, { kind: "email", value: "contact@cabinet-exemple.fr", source: "lien_desinscription" });
    const result = await decideAndProcess(out.approvalId, "valide");
    expect(result.outcome).toBe("bloque");
    expect(smtp.calls + resend.calls).toBe(0);
  });

  it("boîte d'envoi absente au moment de l'envoi : échec clair, jamais de repli sur Resend", async () => {
    const out = await prepare(await prospect());
    await expect(decideAndProcess(out.approvalId, "valide", {}, messaging({ prospectionEmail: undefined }))).rejects.toThrow("Boîte d'envoi de la prospection non branchée");
    expect(resend.calls).toBe(0);
    expect((await messageOf(out.messageId)).status).toBe("echec");
  });

  it("carte de la file : type, aperçu du message et nom de l'entreprise", async () => {
    await prepare(await prospect());
    const [item] = await listApprovals(t.db, { status: "en_attente" });
    const card = toApprovalCard(item);
    expect(card.typeLabel).toBe("Email de prospection");
    expect(card.lead?.name).toBe("CABINET EXEMPLE IMMOBILIER");
    expect(card.message).toMatchObject({ channelLabel: "Email", templateLabel: "Prospection : syndic de copropriétés", recipientMasked: expect.stringContaining("***") });
  });
});

describe("accroche tirée de la source publique", () => {
  it("syndic : une seule copropriété, ou nombre inconnu", () => {
    const one = prospectionDraftFor({ source: "veille_rnic", city: null, rawPayload: { veille: { coproCount: 1, buildings: [] } } }, "X");
    expect(one.accroche).toBe("Votre cabinet gère une copropriété près de chez nous.");
    const named = prospectionDraftFor({ source: "veille_rnic", city: null, rawPayload: { veille: { coproCount: 1, buildings: [{ name: "LES CEDRES" }] } } }, "X");
    expect(named.accroche).toBe("Votre cabinet gère une copropriété près de chez nous, « Les Cedres ».");
    const unknown = prospectionDraftFor({ source: "veille_rnic", city: null, rawPayload: {} }, "X");
    expect(unknown.accroche).toContain("des copropriétés");
  });

  it("société : texte d'une source publique remis sur une ligne, sans caractère de contrôle", () => {
    const draft = prospectionDraftFor({ source: "veille_bodacc", city: "Fontainebleau", rawPayload: {} }, "Le Fournil\n\u0007 de la Forêt");
    expect(draft.accroche).toBe("J'ai vu passer l'installation du Fournil de la Forêt à Fontainebleau. Bienvenue, et bon démarrage !");
    const vowel = prospectionDraftFor({ source: "veille_bodacc", city: null, rawPayload: {} }, "ATELIER DUPONT");
    expect(vowel.accroche).toBe("J'ai vu passer l'installation d'Atelier Dupont. Bienvenue, et bon démarrage !");
  });
});
