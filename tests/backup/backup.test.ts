/**
 * Phase 6 — sauvegarde testée : les 16 tables sont lues, chiffrées, déchiffrées et restaurées dans
 * une base vide identique à l'originale (empreintes) ; mauvaise phrase, fichier abîmé et base
 * cible non vide refusés ; aucune table oubliée.
 */
import { is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { jobs, leadEvents, messages, optOuts, quotes } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import {
  BACKUP_TABLES,
  BackupError,
  compareFingerprints,
  decryptBackup,
  dumpDatabase,
  encryptBackup,
  fingerprint,
  restoreDatabase,
  reviveBackup,
} from "@/lib/backup";
import { insertContact, insertLead, insertUser } from "@/lib/crm/test-fixtures";
import { seedDefaultServiceArea } from "@/lib/geo";
import { seedDefaultTemplates } from "@/lib/messaging";
import { seedDefaultSettings } from "@/lib/settings";

const PASSPHRASE = "une phrase de test assez longue";
let source: TestDb;

beforeAll(async () => {
  source = await createTestDb();
  const owner = await insertUser(source.db, { role: "proprietaire", telegramChatId: "42" });
  await seedDefaultSettings(source.db);
  await seedDefaultServiceArea(source.db);
  await seedDefaultTemplates(source.db);
  const contact = await insertContact(source.db, { firstName: "Nadia", email: "nadia@example.fr", lat: 48.54, consentAt: new Date("2026-11-02T08:00:00.123Z") });
  const lead = await insertLead(source.db, {
    contactId: contact.id,
    service: "vitres",
    status: "devis_valide",
    surfaceM2: 42.5,
    desiredDate: "2026-12-20",
    options: { fenetres: [{ type: "standard", nombre: 8 }] },
    photos: ["leads/x/1.jpg"],
    assignedTo: owner.id,
  });
  const [quote] = await source.db
    .insert(quotes)
    .values({ leadId: lead.id, version: 1, number: "D2026-0001", inputs: { resultat: { totalHtCents: 18_000 } }, totalHtCents: 18_000, status: "valide", validatedBy: owner.id, validatedAt: new Date() })
    .returning();
  await source.db.insert(jobs).values({ leadId: lead.id, quoteId: quote.id, scheduledAt: new Date("2026-12-20T08:00:00Z"), team: [owner.id] });
  await source.db.insert(leadEvents).values({ leadId: lead.id, type: "recu", data: { canal: "site" }, actorType: "systeme" });
  await source.db.insert(messages).values({ leadId: lead.id, contactId: contact.id, direction: "sortant", channel: "email", content: "Bonjour", status: "simule", idempotencyKey: "k-1" });
  await source.db.insert(optOuts).values({ kind: "email", valueHash: "a".repeat(64), source: "lien" });
  await source.db.insert(schema.agentRuns).values({ agent: "collecte", step: "extraction", status: "ok", costMicroEur: 12_345_678_901, leadId: lead.id });
});

afterAll(async () => {
  await source.close();
});

describe("sauvegarde", () => {
  it("couvre toutes les tables du schéma, chacune une fois", () => {
    const all = Object.values(schema).filter((v) => is(v, PgTable));
    expect(BACKUP_TABLES).toHaveLength(all.length);
    expect(new Set(BACKUP_TABLES).size).toBe(all.length);
    for (const table of all) expect(BACKUP_TABLES).toContain(table);
  });

  it("chiffrée puis restaurée dans une base vide : identique, table par table", async () => {
    const data = await dumpDatabase(source.db, new Date("2026-12-05T02:00:00Z"));
    const expected = fingerprint(data);
    expect(expected.contacts.rows).toBe(1);
    expect(expected.templates.rows).toBeGreaterThan(5);

    const file = encryptBackup(data, PASSPHRASE);
    expect(file.subarray(0, 8).toString()).toBe("ALBSAV1\n");
    expect(file.toString("latin1")).not.toContain("nadia@example.fr");

    const reread = reviveBackup(decryptBackup(file, PASSPHRASE));
    const target = await createTestDb();
    try {
      await restoreDatabase(target.db, reread);
      const again = fingerprint(await dumpDatabase(target.db));
      expect(compareFingerprints(expected, again)).toEqual([]);
      // Base cible non vide : refusée, rien n'est écrasé.
      await expect(restoreDatabase(target.db, reread)).rejects.toThrow(/pas vide/);
    } finally {
      await target.close();
    }
  });

  it("mauvaise phrase, fichier abîmé, phrase trop courte : refusés clairement", async () => {
    const file = encryptBackup(await dumpDatabase(source.db), PASSPHRASE);
    expect(() => decryptBackup(file, "une autre phrase assez longue")).toThrow(BackupError);
    const damaged = Buffer.from(file);
    damaged[damaged.length - 1] ^= 0xff;
    expect(() => decryptBackup(damaged, PASSPHRASE)).toThrow(/phrase incorrecte ou fichier abîmé/);
    expect(() => decryptBackup(Buffer.from("bonjour"), PASSPHRASE)).toThrow(/pas une sauvegarde/);
    expect(() => encryptBackup({ format: "albatre-sauvegarde", version: 1, createdAt: "", tables: {} }, "courte")).toThrow(/trop courte/);
  });

  it("une table modifiée change l'empreinte", async () => {
    const data = await dumpDatabase(source.db);
    const changed = { tables: { ...data.tables, contacts: data.tables.contacts.map((c) => ({ ...c, firstName: "Autre" })) } };
    expect(compareFingerprints(fingerprint(data), fingerprint(changed))).toEqual(["contacts"]);
  });
});
