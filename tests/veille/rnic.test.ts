/**
 * Phase 5 — syndics professionnels du registre national des copropriétés (Anah, API tabulaire
 * de data.gouv) : regroupement par syndic, syndics bénévoles exclus, prospects sans doublon.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { collectSyndics, scoreProspect, zoneCitycodes, type VeilleDeps } from "@/agents/veille/run";
import { contacts, leads } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { createFakeLlmClient } from "@/lib/ai";
import { listProspects } from "@/lib/dashboard/veille";
import { createFakeGeocoder, seedDefaultServiceArea } from "@/lib/geo";
import { createFakeTelegramClient } from "@/lib/notify";
import { getSetting, seedDefaultSettings, setSetting } from "@/lib/settings";
import { syndicsFromRows, type RnicRow } from "@/lib/veille/rnic";
import type { FetchLike } from "@/lib/veille/sources";

const RESOURCE = "cc062fa7-4a80-449c-ab73-d2856b455ec9";

function row(values: Partial<RnicRow>): RnicRow {
  return {
    commune: "77288",
    type_de_syndic_benevole_professionnel_non_connu: "professionnel",
    raison_sociale_du_representant_legal: "CABINET MONTESQUIEU ASSET MANAGEMENT ",
    siret_du_representant_legal: "78873919100039",
    commune_du_representant_legal: "MELUN",
    nom_d_usage_de_la_copropriete: "SDC LES LYS",
    adresse_de_reference: "30 r de dammarie 77000 Melun",
    nombre_total_de_lots: 16,
    ...values,
  };
}

const ROWS_BY_COMMUNE: Record<string, RnicRow[]> = {
  "77288": [
    row({}),
    row({ nom_d_usage_de_la_copropriete: "SDC RESIDENCE LES CAPUCINS", nombre_total_de_lots: "40" }),
    row({ raison_sociale_du_representant_legal: "4C IMMOBILIER", siret_du_representant_legal: 49297359900012, nom_d_usage_de_la_copropriete: "LES JARDINS SAINT LOUIS" }),
    row({ type_de_syndic_benevole_professionnel_non_connu: "bénévole", raison_sociale_du_representant_legal: "Jean Dupont", siret_du_representant_legal: null }),
  ],
  "77285": [row({ commune: "77285", nom_d_usage_de_la_copropriete: "SDC DU PARC", nombre_total_de_lots: 24 })],
};

const fakeFetch: FetchLike = async (url) => {
  if (url.startsWith("https://www.data.gouv.fr/api/1/datasets/")) {
    return { ok: true, status: 200, json: async () => ({ resources: [{ id: RESOURCE, title: "Registre T3 2025 - nouveau format", format: "csv", last_modified: "2026-01-05" }] }) };
  }
  const commune = new URL(url).searchParams.get("commune__exact");
  // Le filtre « professionnel » est fait par l'API ; ici, on renvoie tout pour vérifier le filtre du code aussi.
  return { ok: true, status: 200, json: async () => ({ data: commune ? (ROWS_BY_COMMUNE[commune] ?? []) : [row({})], links: { next: null } }) };
};

let t: TestDb;

function deps(): VeilleDeps {
  return {
    db: t.db,
    llm: createFakeLlmClient([JSON.stringify({ pertinence: 88, raison: "Syndic qui gère plusieurs copropriétés à Melun." })]),
    geocoder: createFakeGeocoder(() => null),
    fetch: fakeFetch,
    telegram: createFakeTelegramClient(),
    appUrl: "https://app.exemple.fr",
    now: () => new Date("2026-12-01T06:00:00Z"),
  };
}

beforeAll(async () => {
  t = await createTestDb();
  await seedDefaultSettings(t.db);
  await seedDefaultServiceArea(t.db);
  await setSetting(t.db, "site", { nomZone: "", secteurs: [{ nom: "Melun", ville: "Melun", communes: ["77288", "77285"] }] }, null);
  const agents = await getSetting(t.db, "agents");
  await setSetting(t.db, "agents", { ...agents, agents: { ...agents.agents, veille: { actif: true, simulation: true, critique: false } } }, null);
});

afterAll(async () => {
  await t.close();
});

describe("syndics de copropriétés", () => {
  it("regroupe par syndic professionnel (SIREN), compte copropriétés et lots, exclut les bénévoles", () => {
    const syndics = syndicsFromRows([...ROWS_BY_COMMUNE["77288"], ...ROWS_BY_COMMUNE["77285"]]);
    expect(syndics.map((s) => [s.name, s.siren, s.coproCount, s.lots])).toEqual([
      ["CABINET MONTESQUIEU ASSET MANAGEMENT", "788739191", 3, 80],
      ["4C IMMOBILIER", "492973599", 1, 16],
    ]);
    expect(JSON.stringify(syndics)).not.toContain("Dupont");
    expect(syndics[0].buildings[0]).toEqual({ name: "SDC LES LYS", address: "30 r de dammarie 77000 Melun" });
  });

  it("collecte : un prospect par syndic (segment copropriété), sans doublon au rejeu, puis noté", async () => {
    expect(await zoneCitycodes(t.db)).toEqual(["77285", "77288"]);
    const first = await collectSyndics(deps());
    expect(first).toMatchObject({ status: "ok", sources: { rnic: 2 } });
    const stored = await t.db.select({ lead: leads, contact: contacts }).from(leads).innerJoin(contacts, eq(contacts.id, leads.contactId)).where(eq(leads.source, "veille_rnic"));
    expect(stored).toHaveLength(2);
    const montesquieu = stored.find((s) => s.contact.companyName === "CABINET MONTESQUIEU ASSET MANAGEMENT")!;
    expect(montesquieu.lead).toMatchObject({ status: "nouveau", segment: "copropriete", service: "vitres_copropriete", score: 50, sourceRef: "rnic:788739191" });
    expect(montesquieu.lead.customerMessage).toContain("Syndic de 3 copropriété(s) dans votre zone (80 lots)");
    expect(montesquieu.contact).toMatchObject({ type: "pro", siret: "788739191", firstName: null, email: null });
    expect((await collectSyndics(deps())).newLeadIds).toEqual([]);

    expect(await scoreProspect(deps(), montesquieu.lead.id)).toEqual({ status: "ok" });
    const prospects = await listProspects(t.db);
    expect(prospects[0]).toMatchObject({ name: "CABINET MONTESQUIEU ASSET MANAGEMENT", source: "veille_rnic", score: 88 });
  });
});
