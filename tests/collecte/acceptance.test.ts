/**
 * Critère d'acceptation de la phase 1 (SPEC « Agent 1 ») : 20 demandes de test classées
 * correctement à 100 %, sur le VRAI enchaînement (`processLead`), une vraie base PGlite et les
 * vrais modules ; seuls le modèle IA, le géocodeur, l'email, les SMS et Telegram sont factices.
 * Modèles de messages approuvés, simulation désactivée : les messages partent réellement (vers
 * les faux fournisseurs).
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { processLead, readComplementToken } from "@/agents/collecte";
import { agentRuns, leadEvents } from "@/db/schema";
import { __resetEnvForTests } from "@/lib/env";
import { COLLECTE_CASES, type CollecteCase } from "./cases";
import {
  COLLECTE_TEST_ENV,
  COMPANY_NAME,
  createCollecteHarness,
  deliveredTexts,
  ingest,
  leadMessages,
  loadLeadRow,
  type CollecteHarness,
} from "./harness";

let h: CollecteHarness;
const results = new Map<string, { leadId: string; outcome: Awaited<ReturnType<typeof processLead>> }>();

beforeAll(async () => {
  for (const [key, value] of Object.entries(COLLECTE_TEST_ENV)) vi.stubEnv(key, value);
  __resetEnvForTests();
  h = await createCollecteHarness();
  for (const c of COLLECTE_CASES) {
    h.llm.reply(JSON.stringify(c.extraction));
    const leadId = await ingest(h, c.incoming);
    results.set(c.id, { leadId, outcome: await processLead(h.deps, leadId) });
  }
});

afterAll(async () => {
  await h.close();
  vi.unstubAllEnvs();
  __resetEnvForTests();
});

/** Montant, pourcentage, délai promis ou disponibilité : interdits dans un message de l'agent 1. */
const FORBIDDEN_IN_MESSAGES = [
  /€/,
  /\beuros?\b/i,
  /\d\s*%/,
  /\bremise\b/i,
  /\bgratuit/i,
  /\bprix\b/i,
  /\btarif/i,
  /\bd[ée]lai\b/i,
  /\bsous \d+/i,
  /\bdans les \d+/i,
  /\b\d+\s*(?:h|heures?|jours?)\b/i,
  /\bdisponibilit/i,
];

const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE_RE = /(?:\+33|0)\s?[1-9](?:[\s.-]?\d{2}){4}/;

describe("20 cas d'acceptation de l'agent 1", () => {
  it("le jeu respecte la composition exigée par le cahier des charges", () => {
    const count = (category: CollecteCase["category"]) => COLLECTE_CASES.filter((c) => c.category === category).length;
    expect(COLLECTE_CASES).toHaveLength(20);
    expect(count("hors_zone")).toBe(5);
    expect(count("candidature")).toBe(3);
    expect(count("incomplet")).toBe(4);
    expect(new Set(COLLECTE_CASES.map((c) => c.incoming.sourceRef)).size).toBe(20);
  });

  it.each(COLLECTE_CASES.map((c) => [c.id, c.label, c] as const))("%s — %s", async (_id, _label, c) => {
    const { leadId, outcome } = results.get(c.id)!;
    const lead = await loadLeadRow(h.db, leadId);

    expect(lead.status).toBe(c.expected.status);
    expect(outcome.outcome).toBe(c.expected.status);
    expect(outcome.deferredUntil).toBeUndefined();
    expect(lead.rejectionReason ?? undefined).toBe(c.expected.rejectionReason);
    if (c.expected.status === "a_completer") expect(lead.missingFields).toEqual(c.expected.missingFields);
    else expect(lead.missingFields).toEqual([]);

    // Le bon message (ou aucun), parti une seule fois.
    const sent = await leadMessages(h.db, leadId);
    if (c.expected.template === null) {
      expect(sent).toHaveLength(0);
    } else {
      expect(sent).toHaveLength(1);
      expect(sent[0].templateKey).toBe(c.expected.template);
      expect(sent[0].status).toBe("envoye");
      expect(sent[0].content).not.toMatch(/assistant automatique/i);
    }

    // Demande de complément : le lien du mini-formulaire fonctionne et vise cette demande.
    if (c.expected.template === "complement_infos") {
      const link = sent[0].content.match(/https:\/\/app\.exemple\.fr\/completer\/(\S+)/);
      expect(link).not.toBeNull();
      expect(readComplementToken(link![1], h.clock.now())).toEqual({ leadId });
      expect(lead.complementRequestedAt).not.toBeNull();
      expect(h.emitted).toContainEqual({ type: "complement_demande", leadId, id: `complement-demande-${leadId}` });
    }
    if (c.expected.status === "qualifie") {
      expect(h.emitted).toContainEqual({ type: "lead_qualifie", leadId, id: `lead-qualifie-${leadId}` });
      expect(lead.qualifiedAt).not.toBeNull();
    }

    // Un appel IA journalisé, avec son coût.
    const runs = await h.db.select().from(agentRuns).where(eq(agentRuns.leadId, leadId));
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ agent: "collecte", step: "extraction", status: "ok" });
    expect(runs[0].costMicroEur).toBeGreaterThan(0);
  });

  it("aucun texte envoyé ne parle d'assistant automatique, et chacun nomme la société", () => {
    const texts = [...h.email.sent.map((m) => m.text), ...h.sms.sent.map((m) => m.text)];
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) {
      expect(text).not.toMatch(/assistant automatique/i);
      expect(text).toContain(COMPANY_NAME);
    }
  });

  it("aucun texte envoyé n'annonce de prix, de remise, de délai ni de disponibilité", () => {
    for (const text of deliveredTexts(h)) {
      // Les liens (jeton, désinscription) sont retirés : ils contiennent des chiffres sans sens.
      const prose = text.replace(/https?:\/\/\S+/g, "");
      for (const pattern of FORBIDDEN_IN_MESSAGES) expect(prose, `${pattern} dans « ${prose} »`).not.toMatch(pattern);
    }
  });

  it("les notifications Telegram ne contiennent ni téléphone ni email", () => {
    expect(h.telegram.sent.length).toBeGreaterThan(0);
    for (const { text } of h.telegram.sent) {
      expect(text).not.toMatch(EMAIL_RE);
      // Le lien vers la fiche porte un identifiant aléatoire dont les chiffres peuvent ressembler
      // à un numéro (« …0386-4608-84… ») : on ne cherche le téléphone que dans le texte.
      expect(text.replace(/https?:\/\/\S+/g, "")).not.toMatch(PHONE_RE);
    }
  });

  it("un appel IA par demande, et un seul message au plus par demande", async () => {
    expect(h.llm.calls).toHaveLength(20);
    expect(h.llm.pending()).toBe(0);
    const runs = await h.db.select().from(agentRuns);
    expect(runs).toHaveLength(20);
    expect(h.email.sent.length + h.sms.sent.length).toBe(
      COLLECTE_CASES.filter((c) => c.expected.template !== null).length,
    );
  });

  it("les demandes non commerciales ne reçoivent rien et l'équipe est prévenue des qualifiées", async () => {
    const qualified = COLLECTE_CASES.filter((c) => c.expected.status === "qualifie");
    const qualifiedNotifications = h.telegram.sent.filter((m) => m.text.includes("Nouveau lead qualifié"));
    expect(qualifiedNotifications).toHaveLength(qualified.length);
    for (const c of COLLECTE_CASES.filter((x) => x.expected.template === null)) {
      const { leadId } = results.get(c.id)!;
      const events = await h.db.select().from(leadEvents).where(eq(leadEvents.leadId, leadId));
      expect(events.some((e) => e.type === "message_bloque")).toBe(false);
    }
  });

  it("le contact d'une demande professionnelle est passé en « pro »", async () => {
    const { leadId } = results.get("C16")!;
    const lead = await loadLeadRow(h.db, leadId);
    const contact = await h.db.query.contacts.findFirst({ where: (c, { eq: e }) => e(c.id, lead.contactId) });
    expect(contact).toMatchObject({ type: "pro", companyName: "Syndic Bellevue Gestion" });
  });
});
