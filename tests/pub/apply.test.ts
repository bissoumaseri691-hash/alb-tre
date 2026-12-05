/**
 * Phase 4d — décisions de l'agent 4 appliquées chez Meta, seulement après validation :
 * garde-fous (réglage, jeton, compte, agent), simulation (rien changé chez Meta, création
 * seulement vérifiée), pause, variantes créées EN PAUSE sans doublon au rejeu, textes modifiés
 * recontrôlés, activation d'un clic sous le plafond de budget.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agentRuns, approvals, users } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { activateCreatedAd, applyAdDecision, parseEditedVariants, variantAdName, type AdApplication, type ApplyDeps } from "@/agents/pub/apply";
import { insertUser } from "@/lib/crm/test-fixtures";
import { listAdDecisions } from "@/lib/dashboard/ads";
import { copyableSpec, createFakeMetaAdsWriter, MetaWriteRejectedError, type AdBudget, type AdForCopy } from "@/lib/meta/ads-write";
import { MetaGraphError, MetaPermissionError } from "@/lib/meta/graph";
import { getSetting, seedDefaultSettings, setSetting } from "@/lib/settings";

const NOW = new Date("2026-12-07T09:00:00Z");
let t: TestDb;
let ownerId: string;

const VARIANTS = [
  { titre: "Des vitres nettes à Melun", texte: "Maison ou appartement : nous lavons vos vitres, cadres et rebords. Demandez votre devis en ligne.", description: "Devis en ligne" },
  { titre: "Plus de lumière chez vous", texte: "Une équipe soigneuse pour vos vitres intérieures et extérieures, autour de Melun.", description: null },
  { titre: "Vos vitres, notre métier", texte: "Lavage de vitres pour particuliers et professionnels. Recevez votre devis rapidement." },
];

const SOURCE: AdForCopy = copyableSpec({
  adset_id: "2380001",
  creative: {
    object_story_spec: {
      page_id: "1050001",
      link_data: {
        link: "https://fb.me/",
        message: "Vos vitres comme neuves.",
        name: "Vitres impeccables",
        image_hash: "abc123",
        call_to_action: { type: "SIGN_UP", value: { lead_gen_form_id: "4440001" } },
      },
    },
  },
});

type FakeWriter = ReturnType<typeof createFakeMetaAdsWriter>;

function deps(writer: FakeWriter, writerConfigured = true): ApplyDeps {
  return { db: t.db, writer, writerConfigured, now: () => NOW };
}

function fakeWriter(extra: { budgets?: Record<string, AdBudget>; fail?: Error; failOnCreate?: { at: number; error: Error }; sources?: Record<string, AdForCopy> } = {}): FakeWriter {
  return createFakeMetaAdsWriter({ sources: extra.sources ?? { "120003": SOURCE }, budgets: extra.budgets, fail: extra.fail, failOnCreate: extra.failOnCreate });
}

async function setPub(values: { ecritureMeta?: boolean; compteId?: string; plafondJourCents?: number }) {
  const pub = await getSetting(t.db, "publicite");
  await setSetting(t.db, "publicite", { ...pub, ...values }, null);
}

async function setAgent(actif: boolean, simulation: boolean) {
  const agents = await getSetting(t.db, "agents");
  // Simulation globale coupée : seule celle de l'agent compte ici.
  await setSetting(t.db, "agents", { ...agents, simulationGlobale: false, agents: { ...agents.agents, pub: { actif, simulation, critique: false } } }, null);
}

async function insertApproval(kind: "couper" | "variantes", status: "valide" | "modifie" | "refuse" = "valide", extra: Record<string, unknown> = {}): Promise<string> {
  const preview =
    kind === "couper"
      ? { kind: "couper", adId: "120005", adName: "Pub chère" }
      : { kind: "variantes", sourceAdId: "120003", sourceAdName: "Avant/après", variants: VARIANTS };
  const [row] = await t.db
    .insert(approvals)
    .values({
      type: "pub",
      objectType: kind === "couper" ? "pub_pause" : "pub_variantes",
      objectId: kind === "couper" ? "120005" : "semaine-2026-12-06",
      summary: kind === "couper" ? "Couper la pub « Pub chère »" : "3 variantes de texte",
      preview: { ...preview, ...extra },
      proposedBy: "pub",
      status,
      decidedBy: ownerId,
      decidedAt: NOW,
      comment: status === "refuse" ? "Non" : null,
    })
    .returning({ id: approvals.id });
  return row.id;
}

async function applicationOf(id: string): Promise<AdApplication | undefined> {
  const [row] = await t.db.select({ preview: approvals.preview }).from(approvals).where(eq(approvals.id, id));
  return row.preview.application as AdApplication | undefined;
}

beforeAll(async () => {
  t = await createTestDb();
  await seedDefaultSettings(t.db);
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  for (const table of [agentRuns, approvals, users]) await t.db.delete(table);
  ownerId = (await insertUser(t.db, { role: "proprietaire" })).id;
  await setPub({ ecritureMeta: true, compteId: "123", plafondJourCents: 3_000 });
  await setAgent(true, false);
});

describe("textes modifiés", () => {
  it("relus au format de la carte, recontrôlés comme une sortie d'IA", () => {
    const ok = parseEditedVariants(
      "Variante 1\nTitre : Des vitres nettes\nTexte : Nous lavons vos vitres, cadres et rebords.\nSur deux lignes.\nDescription : Devis en ligne\n\nVariante 2\nTitre : Plus de lumière\nTexte : Une équipe soigneuse pour vos vitres.",
    );
    expect(ok).toEqual({
      ok: true,
      variants: [
        { titre: "Des vitres nettes", texte: "Nous lavons vos vitres, cadres et rebords.\nSur deux lignes.", description: "Devis en ligne" },
        { titre: "Plus de lumière", texte: "Une équipe soigneuse pour vos vitres.", description: null },
      ],
    });
    const bad = parseEditedVariants("Variante 1\nTitre : Résultat garanti\nTexte : Nous lavons vos vitres dès 3 € la vitre.");
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.message).toMatch(/garanti.*montant|montant.*garanti/);
    expect(parseEditedVariants("Variante 1\nTitre : Ok\nTexte : court").ok).toBe(false);
    expect(parseEditedVariants("   ").ok).toBe(false);
  });

  it("nom de pub reconnaissable et unique par validation et variante", () => {
    expect(variantAdName("0123456789abcdef", "Avant/après", 1)).toBe("Albâtre · Avant/après · variante 2 (01234567)");
  });
});

describe("garde-fous", () => {
  it("écriture non autorisée, jeton absent, compte vide, agent éteint : à faire à la main, aucun appel", async () => {
    const cases: Array<[() => Promise<void>, boolean, RegExp]> = [
      [() => setPub({ ecritureMeta: false }), true, /non autorisée/],
      [async () => {}, false, /META_ADS_ACCESS_TOKEN/],
      [() => setPub({ compteId: "" }), true, /Compte publicitaire/],
      [() => setAgent(false, false), true, /Agent 4 éteint/],
    ];
    for (const [arrange, configured, reason] of cases) {
      await setPub({ ecritureMeta: true, compteId: "123" });
      await setAgent(true, false);
      await arrange();
      const id = await insertApproval("couper");
      const writer = fakeWriter();
      const out = await applyAdDecision(deps(writer, configured), id);
      expect(out.outcome).toBe("a_faire_a_la_main");
      expect(out.outcome !== "ignore" && out.message).toMatch(reason);
      expect(out.outcome !== "ignore" && out.message).toMatch(/Gestionnaire de publicités/);
      expect(writer.calls).toEqual([]);
      await t.db.delete(approvals);
    }
  });

  it("proposition refusée, encore en attente ou d'un autre type : ignorée", async () => {
    const writer = fakeWriter();
    expect(await applyAdDecision(deps(writer), await insertApproval("couper", "refuse"))).toEqual({ outcome: "ignore" });
    const [pending] = await t.db
      .insert(approvals)
      .values({ type: "pub", objectType: "pub_pause", objectId: "9", summary: "x", proposedBy: "pub" })
      .returning({ id: approvals.id });
    expect(await applyAdDecision(deps(writer), pending.id)).toEqual({ outcome: "ignore" });
    expect(writer.calls).toEqual([]);
  });
});

describe("couper", () => {
  it("simulation : rien n'est changé chez Meta", async () => {
    await setAgent(true, true);
    const id = await insertApproval("couper");
    const writer = fakeWriter();
    expect((await applyAdDecision(deps(writer), id)).outcome).toBe("simule");
    expect(writer.calls).toEqual([]);
    const runs = await t.db.select().from(agentRuns).where(eq(agentRuns.step, "appliquer_decision"));
    expect(runs).toHaveLength(1);
    expect(runs[0].simulated).toBe(true);
  });

  it("pub mise en pause une seule fois, même si l'événement est rejoué", async () => {
    const id = await insertApproval("couper");
    const writer = fakeWriter();
    expect(await applyAdDecision(deps(writer), id)).toEqual({ outcome: "applique", message: "Pub mise en pause chez Meta." });
    expect(await applyAdDecision(deps(writer), id)).toMatchObject({ outcome: "applique" });
    expect(writer.calls).toEqual(["status:120005:PAUSED"]);
    expect((await applicationOf(id))?.status).toBe("applique");
  });

  it("droits manquants : erreur notée (ligne rouge), pas d'exception ; panne passagère : remonte pour être rejouée", async () => {
    const id = await insertApproval("couper");
    const denied = fakeWriter({ fail: new MetaPermissionError("Écriture refusée par Meta : permission ads_management manquante", { httpStatus: 403, code: 200, subcode: null, fbtraceId: null }) });
    const out = await applyAdDecision(deps(denied), id);
    expect(out.outcome).toBe("erreur");
    expect(out.outcome !== "ignore" && out.message).toMatch(/ads_management/);
    const [run] = await t.db.select().from(agentRuns).where(eq(agentRuns.step, "appliquer_decision"));
    expect(run.status).toBe("erreur");

    const id2 = await insertApproval("couper", "valide", { adId: "120006" });
    await t.db.update(approvals).set({ objectId: "120006" }).where(eq(approvals.id, id2));
    const down = fakeWriter({ fail: new MetaGraphError("indisponible", { httpStatus: 503, code: null, subcode: null, fbtraceId: null }) });
    await expect(applyAdDecision(deps(down), id2)).rejects.toBeInstanceOf(MetaGraphError);
    expect(await applicationOf(id2)).toBeUndefined();
    // Une erreur peut être retentée : Meta répond, la pub est mise en pause.
    const ok = fakeWriter();
    expect((await applyAdDecision(deps(ok), id)).outcome).toBe("applique");
  });
});

describe("variantes", () => {
  it("simulation : chaque pub VÉRIFIÉE par Meta (validate_only), rien de créé", async () => {
    await setAgent(true, true);
    const id = await insertApproval("variantes");
    const writer = fakeWriter();
    const out = await applyAdDecision(deps(writer), id);
    expect(out).toMatchObject({ outcome: "simule" });
    expect(writer.created.map((c) => c.validateOnly)).toEqual([true, true, true]);
    expect(writer.calls.filter((c) => c.endsWith(":reel"))).toEqual([]);
  });

  it("une pub EN PAUSE par variante, même image, lien et formulaire ; textes remplacés ; aucun doublon au rejeu", async () => {
    const id = await insertApproval("variantes");
    const writer = fakeWriter();
    const out = await applyAdDecision(deps(writer), id);
    expect(out).toMatchObject({ outcome: "applique" });
    expect(writer.created).toHaveLength(3);
    for (const [i, c] of writer.created.entries()) {
      expect(c).toMatchObject({ adsetId: "2380001", validateOnly: false, name: variantAdName(id, "Avant/après", i) });
      expect(c.spec.link_data).toMatchObject({ link: "https://fb.me/", image_hash: "abc123", message: VARIANTS[i].texte, name: VARIANTS[i].titre });
      expect(c.spec.link_data.call_to_action?.value?.lead_gen_form_id).toBe("4440001");
    }
    expect(writer.created[1].spec.link_data).not.toHaveProperty("description");
    const app = await applicationOf(id);
    expect(app?.ads?.map((a) => [a.variant, a.activatedAt])).toEqual([
      [1, null],
      [2, null],
      [3, null],
    ]);
    expect(await applyAdDecision(deps(writer), id)).toMatchObject({ outcome: "applique" });
    expect(writer.created).toHaveLength(3);
  });

  it("coupure au milieu : au rejeu, les pubs déjà créées (même nom dans l'ensemble) ne sont pas recréées", async () => {
    const id = await insertApproval("variantes");
    const writer = fakeWriter({ failOnCreate: { at: 2, error: new MetaGraphError("délai dépassé", { httpStatus: null, code: null, subcode: null, fbtraceId: null }) } });
    await expect(applyAdDecision(deps(writer), id)).rejects.toBeInstanceOf(MetaGraphError);
    expect(writer.created).toHaveLength(1);
    const out = await applyAdDecision(deps(writer), id);
    expect(out).toMatchObject({ outcome: "applique" });
    expect(writer.created.map((c) => c.name)).toEqual([0, 1, 2].map((i) => variantAdName(id, "Avant/après", i)));
    expect((await applicationOf(id))?.ads).toHaveLength(3);
  });

  it("texte modifié : seules les variantes relues sont créées ; un texte non conforme → rien n'est créé", async () => {
    const id = await insertApproval("variantes", "modifie", {
      editedContent: "Variante 1\nTitre : Vitres nettes à Melun\nTexte : Nous lavons vos vitres, cadres et rebords, autour de Melun.",
    });
    const writer = fakeWriter();
    expect(await applyAdDecision(deps(writer), id)).toMatchObject({ outcome: "applique" });
    expect(writer.created.map((c) => c.spec.link_data.name)).toEqual(["Vitres nettes à Melun"]);

    const bad = await insertApproval("variantes", "modifie", {
      editedContent: "Variante 1\nTitre : Le meilleur laveur\nTexte : Nous lavons vos vitres avec 20 % de remise ce mois-ci.",
    });
    const w2 = fakeWriter();
    const out = await applyAdDecision(deps(w2), bad);
    expect(out.outcome).toBe("erreur");
    expect(out.outcome !== "ignore" && out.message).toMatch(/Rien n'a été créé/);
    expect(w2.calls).toEqual([]);
  });

  it("pub source vidéo ou carrousel : à faire à la main", async () => {
    const id = await insertApproval("variantes");
    const writer = fakeWriter({ sources: { "120003": copyableSpec({ adset_id: "1", creative: { object_story_spec: { page_id: "2", video_data: {} } } }) } });
    const out = await applyAdDecision(deps(writer), id);
    expect(out.outcome).toBe("a_faire_a_la_main");
    expect(writer.created).toEqual([]);
  });

  it("contenu refusé par Meta : erreur notée avec le message, pas d'exception", async () => {
    const id = await insertApproval("variantes");
    const writer = fakeWriter({ failOnCreate: { at: 1, error: new MetaWriteRejectedError("Meta a refusé la demande (création d'une pub en pause) : Invalid parameter") } });
    const out = await applyAdDecision(deps(writer), id);
    expect(out.outcome).toBe("erreur");
    expect(out.outcome !== "ignore" && out.message).toMatch(/Invalid parameter/);
  });
});

describe("activer d'un clic", () => {
  async function created(): Promise<{ id: string; adId: string; writer: FakeWriter }> {
    const id = await insertApproval("variantes");
    const writer = fakeWriter();
    await applyAdDecision(deps(writer), id);
    return { id, adId: (await applicationOf(id))!.ads![0].adId, writer };
  }

  it("sous le plafond : pub activée, date et personne notées ; second clic sans effet", async () => {
    const { id, adId } = await created();
    const writer = fakeWriter({ budgets: { [adId]: { dailyCents: 2_500, lifetimeCents: null, level: "ensemble" } } });
    expect(await activateCreatedAd(deps(writer), { approvalId: id, adId, userId: ownerId })).toMatchObject({ ok: true });
    expect(writer.calls).toEqual([`budget:${adId}`, `status:${adId}:ACTIVE`]);
    const ad = (await applicationOf(id))!.ads!.find((a) => a.adId === adId)!;
    expect(ad.activatedBy).toBe(ownerId);
    expect(ad.activatedAt).toBe(NOW.toISOString());
    expect(await activateCreatedAd(deps(writer), { approvalId: id, adId, userId: ownerId })).toEqual({ ok: true, message: "Cette pub est déjà activée." });
    expect(writer.calls).toHaveLength(2);
  });

  it("budget au-dessus du plafond, budget total seulement, plafond à 0 : refus, rien d'activé", async () => {
    const { id, adId } = await created();
    const above = fakeWriter({ budgets: { [adId]: { dailyCents: 5_000, lifetimeCents: null, level: "campagne" } } });
    const r1 = await activateCreatedAd(deps(above), { approvalId: id, adId, userId: ownerId });
    expect(r1).toMatchObject({ ok: false });
    expect(!r1.ok && r1.message).toMatch(/campagne : 50 €, au-dessus du plafond de 30 €/);
    expect(above.calls).not.toContain(`status:${adId}:ACTIVE`);

    const lifetime = fakeWriter({ budgets: { [adId]: { dailyCents: null, lifetimeCents: 50_000, level: "ensemble" } } });
    expect((await activateCreatedAd(deps(lifetime), { approvalId: id, adId, userId: ownerId })).ok).toBe(false);
    expect(lifetime.calls).not.toContain(`status:${adId}:ACTIVE`);

    await setPub({ plafondJourCents: 0 });
    const noCap = fakeWriter({ budgets: { [adId]: { dailyCents: 100, lifetimeCents: null, level: "ensemble" } } });
    const r3 = await activateCreatedAd(deps(noCap), { approvalId: id, adId, userId: ownerId });
    expect(!r3.ok && r3.message).toMatch(/plafond/);
    expect(noCap.calls).toEqual([]);
  });

  it("simulation, écriture coupée, pub non créée par l'application : refus sans appel", async () => {
    const { id, adId } = await created();
    const writer = fakeWriter({ budgets: { [adId]: { dailyCents: 1_000, lifetimeCents: null, level: "ensemble" } } });
    await setAgent(true, true);
    expect(await activateCreatedAd(deps(writer), { approvalId: id, adId, userId: ownerId })).toMatchObject({ ok: false, message: expect.stringMatching(/simulation/) });
    await setAgent(true, false);
    await setPub({ ecritureMeta: false });
    expect((await activateCreatedAd(deps(writer), { approvalId: id, adId, userId: ownerId })).ok).toBe(false);
    await setPub({ ecritureMeta: true });
    expect((await activateCreatedAd(deps(writer), { approvalId: id, adId: "999", userId: ownerId })).ok).toBe(false);
    expect(writer.calls).toEqual([]);
  });

  it("écran Publicité : décisions tranchées avec leur suite chez Meta", async () => {
    const { id } = await created();
    await insertApproval("couper", "refuse");
    const rows = await listAdDecisions(t.db, { now: NOW });
    expect(rows).toHaveLength(2);
    const variantes = rows.find((r) => r.approvalId === id)!;
    expect(variantes).toMatchObject({ kind: "variantes", decision: "valide", application: { status: "applique" } });
    expect(variantes.application?.ads).toHaveLength(3);
    expect(rows.find((r) => r.kind === "couper")).toMatchObject({ decision: "refuse", application: null });
  });
});
