import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "@/db/testing";
import { contacts, leads } from "@/db/schema";
import {
  getSetting,
  InvalidSettingError,
  seedDefaultSettings,
  setSetting,
  SETTINGS_DEFAULTS,
} from "@/lib/settings";

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
});

afterAll(async () => {
  await t.close();
});

describe("Phase 0 — migrations et sécurité de la base", () => {
  it("les migrations se rejouent sur une base vide et créent les 18 tables", async () => {
    const res = await t.db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`,
    );
    const names = (res as unknown as { rows: { table_name: string }[] }).rows.map((r) => r.table_name);
    expect(names).toEqual([
      "ad_snapshots",
      "agent_runs",
      "appointments",
      "approvals",
      "capi_events",
      "commissions",
      "contacts",
      "jobs",
      "lead_events",
      "leads",
      "messages",
      "opt_outs",
      "price_rules",
      "quotes",
      "service_areas",
      "settings",
      "templates",
      "users",
    ]);
  });

  it("Row Level Security est activée sur toutes les tables", async () => {
    const res = await t.db.execute(
      sql`select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind = 'r'`,
    );
    const rows = (res as unknown as { rows: { relname: string; relrowsecurity: boolean }[] }).rows;
    expect(rows.length).toBe(18);
    for (const row of rows) expect(row.relrowsecurity, row.relname).toBe(true);
  });

  it("(source, référence source) est unique : un webhook rejoué ne crée pas de doublon", async () => {
    const [contact] = await t.db.insert(contacts).values({ firstName: "Test" }).returning();
    await t.db.insert(leads).values({ contactId: contact.id, source: "meta_lead_ads", sourceRef: "1234567890123456" });
    const replay = await t.db
      .insert(leads)
      .values({ contactId: contact.id, source: "meta_lead_ads", sourceRef: "1234567890123456" })
      .onConflictDoNothing()
      .returning();
    expect(replay).toHaveLength(0);
    // Même référence mais autre source : autorisé.
    const other = await t.db
      .insert(leads)
      .values({ contactId: contact.id, source: "site", sourceRef: "1234567890123456" })
      .returning();
    expect(other).toHaveLength(1);
  });
});

describe("Phase 0 — réglages de la société", () => {
  it("renvoie la valeur par défaut si le réglage est absent", async () => {
    const societe = await getSetting(t.db, "societe");
    expect(societe.nom).toBe(SETTINGS_DEFAULTS.societe.nom);
  });

  it("le mode simulation global est activé par défaut (rien ne part)", () => {
    expect(SETTINGS_DEFAULTS.agents.simulationGlobale).toBe(true);
  });

  it("seed n'écrase pas un réglage existant, et l'écriture est validée par Zod", async () => {
    await setSetting(t.db, "societe", { ...SETTINGS_DEFAULTS.societe, nom: "Nettoyage Test" }, null);
    await seedDefaultSettings(t.db);
    expect((await getSetting(t.db, "societe")).nom).toBe("Nettoyage Test");

    await expect(
      setSetting(t.db, "ia", { ...SETTINGS_DEFAULTS.ia, plafondMensuelEur: -5 }, null),
    ).rejects.toBeInstanceOf(InvalidSettingError);
  });
});
