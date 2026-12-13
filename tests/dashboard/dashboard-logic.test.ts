/**
 * Logique du tableau de bord (étape 4) : pipeline, fiche lead, file « À valider ».
 * PGlite + banc d'essai de l'agent 1 (réglages, zone, modèles, propriétaire) + un employé.
 * Les droits sont vérifiés dans la logique, pas seulement dans l'interface.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { processLead } from "@/agents/collecte";
import { approvals, leadEvents, leads, users, type LeadEvent } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth/types";
import { decideAndDispatch, loadApprovalsPage } from "@/lib/dashboard/approvals";
import { loadLeadPhotos, loadLeadView } from "@/lib/dashboard/lead";
import {
  addNote,
  assignLead,
  manualRelaunchEventId,
  moveLead,
  relaunchProcessing,
  updateFiche,
} from "@/lib/dashboard/lead-actions";
import { callPolicy, describeEvent, stillMissing } from "@/lib/dashboard/lead-model";
import { loadPipeline } from "@/lib/dashboard/pipeline";
import { applyMove, groupByStatus, parsePipelineSearch, reasonKindFor, type PipelineCard } from "@/lib/dashboard/pipeline-model";
import { __resetEnvForTests } from "@/lib/env";
import { COLLECTE_CASES } from "../collecte/cases";
import { COLLECTE_TEST_ENV, createCollecteHarness, ingest, loadLeadRow, type CollecteHarness, type HarnessOptions } from "../collecte/harness";

let h: CollecteHarness;
let open = false;
let owner: CurrentUser;
let employee: CurrentUser;

async function setup(opts: HarnessOptions = {}) {
  h = await createCollecteHarness(opts);
  open = true;
  const [row] = await h.db.select().from(users).limit(1);
  owner = { id: row.id, email: row.email, role: "proprietaire", fullName: "Propriétaire", aal: "aal2" };
  const employeeId = randomUUID();
  await h.db.insert(users).values({ id: employeeId, email: "employe@exemple.fr", fullName: "Sam Employé", role: "employe" });
  employee = { id: employeeId, email: "employe@exemple.fr", role: "employe", fullName: "Sam Employé", aal: "aal1" };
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

function caseIncoming(id: string) {
  const c = COLLECTE_CASES.find((x) => x.id === id);
  if (!c) throw new Error(id);
  return c;
}

async function ingestCase(id: string): Promise<string> {
  return ingest(h, caseIncoming(id).incoming);
}

async function processCase(id: string): Promise<string> {
  const c = caseIncoming(id);
  h.llm.reply(JSON.stringify(c.extraction));
  const leadId = await ingest(h, c.incoming);
  await processLead(h.deps, leadId);
  return leadId;
}

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
}

async function eventsOf(leadId: string, type: string) {
  return (await h.db.select().from(leadEvents).where(eq(leadEvents.leadId, leadId))).filter((e) => e.type === type);
}

// ---------------------------------------------------------------------------

describe("pipeline : fonctions pures", () => {
  it("filtres de l'URL : valeurs invalides ignorées", () => {
    expect(parsePipelineSearch({ source: "site", segment: "nimporte", q: "  Melun ", assignee: "pas-un-uuid" })).toEqual({
      source: "site",
      q: "Melun",
    });
    expect(parsePipelineSearch({ source: ["meta_lead_ads", "site"] })).toEqual({ source: "meta_lead_ads" });
    expect(parsePipelineSearch({})).toEqual({});
  });

  it("regroupement, déplacement affiché et motifs obligatoires", () => {
    const card = { id: "a", status: "nouveau", targets: ["qualifie"] } as PipelineCard;
    const moved = applyMove([card], { leadId: "a", to: "qualifie" });
    expect(moved[0]).toMatchObject({ status: "qualifie", targets: [] });
    expect(groupByStatus(moved).qualifie).toHaveLength(1);
    expect(groupByStatus(moved).nouveau).toHaveLength(0);
    expect(reasonKindFor("rejete")).toBe("rejection");
    expect(reasonKindFor("perdu")).toBe("loss");
    expect(reasonKindFor("contacte")).toBeNull();
  });
});

describe("pipeline : données selon le rôle", () => {
  it("le propriétaire voit tout ; l'employé seulement ses demandes, quel que soit le filtre", async () => {
    await setup();
    const a = await ingestCase("C13");
    const b = await ingestCase("C14");
    await h.db.update(leads).set({ assignedTo: employee.id }).where(eq(leads.id, b));
    const now = h.clock.now();

    const all = await loadPipeline(h.db, owner, {}, now);
    expect(all.cards.map((c) => c.id).sort()).toEqual([a, b].sort());
    expect(all.assignees.map((p) => p.name)).toContain("Sam Employé");
    const cardA = all.cards.find((c) => c.id === a)!;
    expect(cardA).toMatchObject({ status: "nouveau", firstName: "Léa", source: "Publicité Meta" });
    expect(cardA.targets).toEqual(["a_completer", "qualifie", "rejete"]);

    const mine = await loadPipeline(h.db, employee, { assignee: owner.id }, now);
    expect(mine.cards.map((c) => c.id)).toEqual([b]);
    expect(mine.assignees).toEqual([]);
  });
});

describe("changement de statut", () => {
  it("un employé ne touche pas une demande qui ne lui est pas assignée", async () => {
    await setup();
    const leadId = await ingestCase("C13");
    expect(await moveLead(h.db, employee, { leadId, to: "qualifie" })).toEqual({
      ok: false,
      error: "Demande introuvable ou inaccessible.",
    });
  });

  it("rejet : motif obligatoire, puis historique au nom de la personne", async () => {
    await setup();
    const leadId = await ingestCase("C13");
    const missing = await moveLead(h.db, owner, { leadId, to: "rejete" });
    expect(missing).toMatchObject({ ok: false, fieldErrors: { rejectionReason: "Motif obligatoire." } });

    const done = await moveLead(h.db, owner, form({ leadId, to: "rejete", rejectionReason: "spam", detail: "Robot" }));
    expect(done).toEqual({ ok: true, message: "Demande passée en « Rejeté »." });
    const lead = await loadLeadRow(h.db, leadId);
    expect(lead).toMatchObject({ status: "rejete", rejectionReason: "spam" });
    const [change] = await eventsOf(leadId, "statut_change");
    expect(change).toMatchObject({ actorType: "humain", actorId: owner.id });
  });

  it("transition interdite expliquée ; même statut sans effet", async () => {
    await setup();
    const leadId = await ingestCase("C13");
    const refused = await moveLead(h.db, owner, { leadId, to: "signe" });
    expect(refused.ok).toBe(false);
    expect(await moveLead(h.db, owner, { leadId, to: "nouveau" })).toEqual({ ok: true });
    expect(await moveLead(h.db, owner, { leadId: "x", to: "nouveau" })).toMatchObject({ ok: false });
  });
});

describe("fiche de chiffrage", () => {
  it("erreurs par champ, puis enregistrement qui retire les champs complétés", async () => {
    await setup();
    const leadId = await processCase("C09"); // « à compléter » : surface manquante
    const before = await loadLeadRow(h.db, leadId);
    expect(before.missingFields).toContain("surface_m2");

    const invalid = await updateFiche(h.db, owner, leadId, form({ surfaceM2: "beaucoup", postcode: "77" }));
    expect(invalid).toMatchObject({ ok: false });
    if (!invalid.ok) expect(Object.keys(invalid.fieldErrors ?? {}).sort()).toEqual(["postcode", "surfaceM2"]);

    const values = {
      service: before.service ?? "",
      surfaceM2: "52,5",
      postcode: before.postcode ?? "",
      city: before.city ?? "",
      addressRaw: before.addressRaw ?? "",
      desiredDateText: before.desiredDateText ?? "",
    };
    expect(await updateFiche(h.db, owner, leadId, form(values))).toEqual({ ok: true, message: "Fiche enregistrée." });
    const after = await loadLeadRow(h.db, leadId);
    expect(after.surfaceM2).toBe(52.5);
    expect(after.missingFields).not.toContain("surface_m2");
  });

  it("stillMissing : un champ rempli depuis n'est plus signalé", () => {
    const base = {
      service: "fin_de_bail",
      surfaceM2: null,
      rooms: null,
      quantity: null,
      soilingLevel: null,
      desiredDate: null,
      desiredDateText: null,
      floor: 3,
      hasElevator: null,
      addressRaw: null,
      postcode: "77000",
      city: null,
      lat: null,
    };
    expect(stillMissing({ ...base, missingFields: ["surface_m2", "localisation", "etage_ascenseur", "inconnu"] })).toEqual([
      "surface_m2",
      "etage_ascenseur",
    ]);
    expect(stillMissing({ ...base, floor: 0, missingFields: ["etage_ascenseur"] })).toEqual([]);
  });
});

describe("note, assignation, relance", () => {
  it("note vide refusée ; note enregistrée dans l'historique", async () => {
    await setup();
    const leadId = await ingestCase("C13");
    expect((await addNote(h.db, owner, leadId, "   ")).ok).toBe(false);
    expect(await addNote(h.db, owner, leadId, "Rappeler jeudi")).toEqual({ ok: true, message: "Note ajoutée." });
    expect(await eventsOf(leadId, "note_appel")).toHaveLength(1);
  });

  it("seul le propriétaire assigne ; l'employé voit ensuite la demande", async () => {
    await setup();
    const leadId = await ingestCase("C13");
    expect((await assignLead(h.db, employee, leadId, employee.id)).ok).toBe(false);
    expect(await assignLead(h.db, owner, leadId, randomUUID())).toMatchObject({ ok: false });
    expect(await assignLead(h.db, owner, leadId, employee.id)).toEqual({ ok: true, message: "Demande assignée." });
    expect(await loadLeadView(h.db, employee, leadId)).not.toBeNull();
    expect((await moveLead(h.db, employee, { leadId, to: "qualifie" })).ok).toBe(true);
    expect(await assignLead(h.db, owner, leadId, "")).toEqual({ ok: true, message: "Demande désassignée." });
    expect(await loadLeadView(h.db, employee, leadId)).toBeNull();
  });

  it("relance du traitement : propriétaire, statut « nouveau » ou « à compléter », historique puis événement", async () => {
    await setup();
    const leadId = await ingestCase("C13");
    const emitted: Array<[string, string]> = [];
    const deps = { now: h.clock.now, emit: async (id: string, eventId: string) => void emitted.push([id, eventId]) };

    expect((await relaunchProcessing(h.db, employee, leadId, deps)).ok).toBe(false);
    expect(await relaunchProcessing(h.db, owner, leadId, deps)).toEqual({ ok: true, message: "Traitement automatique relancé." });
    expect(emitted).toEqual([[leadId, manualRelaunchEventId(leadId, h.clock.now())]]);
    expect(await eventsOf(leadId, "retraitement")).toHaveLength(1);

    const failing = { now: h.clock.now, emit: async () => Promise.reject(new Error("réseau")) };
    expect((await relaunchProcessing(h.db, owner, leadId, failing)).ok).toBe(false);

    await moveLead(h.db, owner, { leadId, to: "qualifie" });
    expect((await relaunchProcessing(h.db, owner, leadId, deps)).ok).toBe(false);
  });
});

describe("fiche lead : vue", () => {
  it("destinataires masqués, bouton Appeler autorisé pour une demande entrante", async () => {
    await setup({ simulation: true });
    const leadId = await processCase("C13");
    const view = await loadLeadView(h.db, owner, leadId);
    expect(view).not.toBeNull();
    expect(view!.call).toEqual({ allowed: true, tel: "tel:+33611223313" });
    expect(view!.messages.length).toBeGreaterThan(0);
    for (const m of view!.messages) expect(m.recipientMasked).not.toContain("lea.bernard@exemple.fr");
    expect(view!.events.map((e) => e.label)).toContain("Demande reçue");
    expect(view!.canRelaunch).toBe(false); // qualifiée
    expect(await loadLeadView(h.db, employee, leadId)).toBeNull();
  });

  it("RGPD : aperçu de la suppression pour le propriétaire seulement", async () => {
    await setup({ simulation: true });
    const leadId = await processCase("C13");
    const ownerView = await loadLeadView(h.db, owner, leadId);
    expect(ownerView!.rgpd).toMatchObject({ leads: 1, quotes: 0, jobs: 0, photos: 0 });
    expect(ownerView!.rgpd!.messages).toBe(ownerView!.messages.length);
    await assignLead(h.db, owner, leadId, employee.id);
    const employeeView = await loadLeadView(h.db, employee, leadId);
    expect(employeeView).not.toBeNull();
    expect(employeeView!.rgpd).toBeNull();
  });

  it("photos : aucune, stockage absent, liens signés (HEIC repéré), stockage en panne", async () => {
    const reports: unknown[] = [];
    const report = (_err: unknown, context: Record<string, unknown>) => reports.push(context);
    const sign = async (paths: string[]) =>
      paths.filter((p) => !p.includes("absente")).map((p) => `https://projet.supabase.co/storage/v1/object/sign/photos/${p}?token=t`);

    expect(await loadLeadPhotos([], sign, report)).toEqual({ status: "aucune" });
    expect(await loadLeadPhotos(["site/a.jpg"], null, report)).toEqual({ status: "indisponible", count: 1, reason: "non_configure" });
    expect(await loadLeadPhotos(["site/a.jpg", "site/b.HEIC", "site/absente.png"], sign, report)).toEqual({
      status: "ok",
      photos: [
        { url: "https://projet.supabase.co/storage/v1/object/sign/photos/site/a.jpg?token=t", heic: false },
        { url: "https://projet.supabase.co/storage/v1/object/sign/photos/site/b.HEIC?token=t", heic: true },
      ],
      missing: 1,
    });
    expect(reports).toEqual([]);
    const broken = async () => {
      throw new Error("Bucket not found");
    };
    expect(await loadLeadPhotos(["site/a.jpg", "site/b.jpg"], broken, report)).toEqual({ status: "indisponible", count: 2, reason: "erreur" });
    expect(reports).toEqual([{ source: "fiche.photos" }]);
  });

  it("règle d'appel (démarchage téléphonique) : tous les cas", () => {
    const phone = "+33611223344";
    expect(callPolicy({ source: "site" }, { type: "particulier", phoneE164: phone, oppositionAt: null })).toEqual({
      allowed: true,
      tel: `tel:${phone}`,
    });
    expect(callPolicy({ source: "meta_lead_ads" }, { type: "particulier", phoneE164: phone, oppositionAt: null }).allowed).toBe(true);
    expect(callPolicy({ source: "veille_bodacc" }, { type: "pro", phoneE164: phone, oppositionAt: null }).allowed).toBe(true);
    expect(callPolicy({ source: "copro" }, { type: "particulier", phoneE164: phone, oppositionAt: null })).toEqual({
      allowed: false,
      reason: "demarchage",
    });
    expect(callPolicy({ source: "site" }, { type: "pro", phoneE164: phone, oppositionAt: new Date() })).toEqual({
      allowed: false,
      reason: "opposition",
    });
    expect(callPolicy({ source: "site" }, { type: "particulier", phoneE164: null, oppositionAt: null })).toEqual({
      allowed: false,
      reason: "sans_telephone",
    });
  });

  it("historique lisible : statut avec motif, note, type inconnu, auteur", () => {
    const base = { id: "e", leadId: "l", createdAt: new Date() } as unknown as LeadEvent;
    const people = new Map([["u1", "Camille"]]);
    expect(
      describeEvent(
        { ...base, type: "statut_change", actorType: "humain", actorId: "u1", data: { from: "nouveau", to: "rejete", rejectionReason: "spam" } },
        people,
      ),
    ).toMatchObject({ label: "Changement de statut", detail: "Nouveau → Rejeté (Spam)", actor: "Camille", kind: "status" });
    expect(describeEvent({ ...base, type: "note_appel", actorType: "humain", actorId: "u9", data: { note: "Ok" } }, people)).toMatchObject({
      detail: "Ok",
      actor: "Une personne",
      kind: "note",
    });
    expect(describeEvent({ ...base, type: "type_futur", actorType: "agent", actorId: "collecte", data: {} }, people)).toMatchObject({
      label: "type_futur",
      actor: "Agent 1 (collecte)",
    });
  });
});

describe("file « À valider »", () => {
  async function pendingApprovalId(): Promise<string> {
    const leadId = await processCase("C13");
    const [approval] = await h.db.select().from(approvals).where(eq(approvals.leadId, leadId));
    return approval.id;
  }

  it("aperçu du message, puis validation unique et suite lancée", async () => {
    await setup({ approveTemplates: false });
    const approvalId = await pendingApprovalId();

    const page = await loadApprovalsPage(h.db);
    expect(page.pending).toHaveLength(1);
    expect(page.pending[0].message?.content).toMatch(/^Nettoyage Test : bonjour Léa/);
    expect(page.pending[0].message?.content).not.toContain("Assistant automatique");
    expect(page.pending[0].lead?.name).toBe("Léa");

    const dispatched: string[] = [];
    const deps = { db: h.db, dispatch: async (id: string) => void dispatched.push(id) };
    expect(await decideAndDispatch(deps, owner, form({ approvalId, decision: "valide" }))).toEqual({
      ok: true,
      message: "Validé : le message part.",
    });
    expect(dispatched).toEqual([approvalId]);
    expect(await decideAndDispatch(deps, owner, form({ approvalId, decision: "valide" }))).toMatchObject({ ok: false });
    expect(dispatched).toHaveLength(1);

    const after = await loadApprovalsPage(h.db);
    expect(after.pending).toHaveLength(0);
    expect(after.history[0]).toMatchObject({ id: approvalId, status: "valide" });
  });

  it("refus sans commentaire ou modification sans texte : erreurs par champ", async () => {
    await setup({ approveTemplates: false });
    const approvalId = await pendingApprovalId();
    const deps = { db: h.db, dispatch: async () => undefined };
    expect(await decideAndDispatch(deps, owner, form({ approvalId, decision: "refuse" }))).toMatchObject({
      ok: false,
      fieldErrors: { comment: "Indiquez pourquoi vous refusez." },
    });
    expect(await decideAndDispatch(deps, owner, form({ approvalId, decision: "modifie", editedContent: " " }))).toMatchObject({
      ok: false,
      fieldErrors: { editedContent: "Le texte modifié est vide." },
    });
    expect(await decideAndDispatch(deps, owner, form({ approvalId: "x", decision: "valide" }))).toMatchObject({ ok: false });
  });

  it("suite impossible à lancer : la décision reste enregistrée et la personne est prévenue", async () => {
    await setup({ approveTemplates: false });
    const approvalId = await pendingApprovalId();
    const deps = { db: h.db, dispatch: async () => Promise.reject(new Error("Inngest injoignable")) };
    const result = await decideAndDispatch(deps, owner, form({ approvalId, decision: "refuse", comment: "Ton" }));
    expect(result.ok).toBe(false);
    const [row] = await h.db.select().from(approvals).where(eq(approvals.id, approvalId));
    expect(row.status).toBe("refuse");
  });
});
