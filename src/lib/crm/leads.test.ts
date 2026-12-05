import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { leadEvents, messages, quotes } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import {
  addLeadNote,
  changeLeadStatus,
  CrmValidationError,
  getLeadDetail,
  LeadNotFoundError,
  recordLeadEvent,
  updateLeadDetails,
} from "@/lib/crm";
import { insertLead, insertUser } from "./test-fixtures";

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
});

afterAll(async () => {
  await t.close();
});

const agent = { actorType: "agent" as const, actorId: "collecte" };

async function eventsOf(leadId: string) {
  return t.db.select().from(leadEvents).where(eq(leadEvents.leadId, leadId));
}

describe("updateLeadDetails", () => {
  it("écrit les champs modifiés et liste leurs noms dans « fiche_modifiee »", async () => {
    const lead = await insertLead(t.db, { surfaceM2: 40, floor: 2 });
    const updated = await updateLeadDetails(
      t.db,
      lead.id,
      { surfaceM2: 52.345, floor: 2, soilingLevel: "tres_sale", missingFields: ["date_souhaitee"], score: 70 },
      agent,
    );
    expect(updated).toMatchObject({
      surfaceM2: 52.35,
      floor: 2,
      soilingLevel: "tres_sale",
      missingFields: ["date_souhaitee"],
      score: 70,
    });
    const events = await eventsOf(lead.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "fiche_modifiee", actorType: "agent", actorId: "collecte" });
    // `floor` n'a pas changé : il n'apparaît pas.
    expect((events[0].data.changedKeys as string[]).sort()).toEqual(
      ["missingFields", "score", "soilingLevel", "surfaceM2"].sort(),
    );
  });

  it("aucun changement réel → aucune écriture ni événement (jsonb comparé sans tenir compte de l'ordre des clés)", async () => {
    const lead = await insertLead(t.db, { options: { vitres: true, balcon: 2 }, photos: ["a.jpg"] });
    const same = await updateLeadDetails(t.db, lead.id, { options: { balcon: 2, vitres: true }, photos: ["a.jpg"] }, agent);
    expect(same.updatedAt.getTime()).toBe(lead.updatedAt.getTime());
    expect(await eventsOf(lead.id)).toHaveLength(0);
  });

  it("le segment suit le service du catalogue, sauf segment explicite", async () => {
    const lead = await insertLead(t.db);
    const a = await updateLeadDetails(t.db, lead.id, { service: "fin_de_chantier" }, agent);
    expect(a).toMatchObject({ service: "fin_de_chantier", segment: "fin_de_chantier" });
    const b = await updateLeadDetails(t.db, lead.id, { service: "bureaux_commerces", segment: "copropriete" }, agent);
    expect(b).toMatchObject({ service: "bureaux_commerces", segment: "copropriete" });
  });

  it("peut remettre un champ à vide (null) explicitement", async () => {
    const lead = await insertLead(t.db, { desiredDate: "2026-12-01" });
    const updated = await updateLeadDetails(t.db, lead.id, { desiredDate: null, desiredDateText: "dès que possible" }, agent);
    expect(updated).toMatchObject({ desiredDate: null, desiredDateText: "dès que possible" });
  });

  it("assignation à un employé", async () => {
    const user = await insertUser(t.db);
    const lead = await insertLead(t.db);
    const updated = await updateLeadDetails(t.db, lead.id, { assignedTo: user.id }, { actorType: "humain", actorId: user.id });
    expect(updated.assignedTo).toBe(user.id);
    const unassigned = await updateLeadDetails(t.db, lead.id, { assignedTo: null }, { actorType: "humain", actorId: user.id });
    expect(unassigned.assignedTo).toBeNull();
  });

  it("assignation à un utilisateur inconnu ou désactivé → refusée", async () => {
    const inactive = await insertUser(t.db, { active: false });
    const lead = await insertLead(t.db);
    await expect(
      updateLeadDetails(t.db, lead.id, { assignedTo: "00000000-0000-4000-8000-0000000000aa" }, agent),
    ).rejects.toBeInstanceOf(CrmValidationError);
    await expect(updateLeadDetails(t.db, lead.id, { assignedTo: inactive.id }, agent)).rejects.toBeInstanceOf(
      CrmValidationError,
    );
  });

  it("valeurs invalides refusées (Zod) : service inconnu, champ manquant inconnu, champ non modifiable", async () => {
    const lead = await insertLead(t.db);
    await expect(updateLeadDetails(t.db, lead.id, { service: "menage_regulier" }, agent)).rejects.toBeInstanceOf(
      CrmValidationError,
    );
    await expect(updateLeadDetails(t.db, lead.id, { missingFields: ["prix"] }, agent)).rejects.toBeInstanceOf(
      CrmValidationError,
    );
    await expect(updateLeadDetails(t.db, lead.id, { rooms: 2.5 }, agent)).rejects.toBeInstanceOf(CrmValidationError);
    await expect(updateLeadDetails(t.db, lead.id, { desiredDate: "2026-02-30" }, agent)).rejects.toBeInstanceOf(
      CrmValidationError,
    );
    // Le statut ne se change jamais par ce biais (transitions contrôlées).
    await expect(
      updateLeadDetails(t.db, lead.id, { status: "signe" } as never, agent),
    ).rejects.toBeInstanceOf(CrmValidationError);
    expect(await eventsOf(lead.id)).toHaveLength(0);
  });

  it("demande inconnue → LeadNotFoundError", async () => {
    await expect(
      updateLeadDetails(t.db, "00000000-0000-4000-8000-000000000000", { floor: 1 }, agent),
    ).rejects.toBeInstanceOf(LeadNotFoundError);
  });
});

describe("addLeadNote", () => {
  it("enregistre la note d'appel (auteur humain)", async () => {
    const user = await insertUser(t.db);
    const lead = await insertLead(t.db);
    await addLeadNote(t.db, lead.id, "  Rappeler jeudi après 18 h  ", user.id);
    const [event] = await eventsOf(lead.id);
    expect(event).toMatchObject({
      type: "note_appel",
      actorType: "humain",
      actorId: user.id,
      data: { note: "Rappeler jeudi après 18 h" },
    });
  });

  it("note vide, demande inconnue ou utilisateur invalide → erreur", async () => {
    const user = await insertUser(t.db);
    const lead = await insertLead(t.db);
    await expect(addLeadNote(t.db, lead.id, "   ", user.id)).rejects.toBeInstanceOf(CrmValidationError);
    await expect(addLeadNote(t.db, "00000000-0000-4000-8000-000000000000", "ok", user.id)).rejects.toBeInstanceOf(
      LeadNotFoundError,
    );
    await expect(addLeadNote(t.db, lead.id, "ok", "pas-un-uuid")).rejects.toThrow();
  });
});

describe("recordLeadEvent", () => {
  it("plusieurs événements dans une même transaction restent ordonnés", async () => {
    const lead = await insertLead(t.db);
    await t.db.transaction(async (tx) => {
      for (const type of ["geocode", "extrait", "complement_demande"]) {
        await recordLeadEvent(tx, { leadId: lead.id, type, actorType: "agent", actorId: "collecte" });
      }
    });
    const detail = await getLeadDetail(t.db, lead.id);
    expect(detail?.events.map((e) => e.type)).toEqual(["complement_demande", "extrait", "geocode"]);
  });
});

describe("getLeadDetail", () => {
  it("renvoie la demande, le contact, l'historique, les messages, les devis et l'employé assigné", async () => {
    const user = await insertUser(t.db, { fullName: "Sam Employé" });
    const lead = await insertLead(t.db, { assignedTo: user.id });
    await changeLeadStatus(t.db, { leadId: lead.id, to: "qualifie", actorType: "agent" });
    await addLeadNote(t.db, lead.id, "Client joignable le soir", user.id);

    await t.db.insert(messages).values([
      { leadId: lead.id, contactId: lead.contactId, direction: "sortant", channel: "sms", content: "premier", status: "simule", createdAt: new Date("2026-11-01T10:00:00Z") },
      { leadId: lead.id, contactId: lead.contactId, direction: "sortant", channel: "email", content: "second", status: "simule", createdAt: new Date("2026-11-02T10:00:00Z") },
    ]);
    await t.db.insert(quotes).values([
      { leadId: lead.id, version: 1, inputs: {} },
      { leadId: lead.id, version: 3, inputs: {} },
      { leadId: lead.id, version: 2, inputs: {} },
    ]);

    const detail = await getLeadDetail(t.db, lead.id);
    expect(detail).not.toBeNull();
    expect(detail!.lead.id).toBe(lead.id);
    expect(detail!.contact.id).toBe(lead.contactId);
    expect(detail!.events.map((e) => e.type)).toEqual(["note_appel", "statut_change"]);
    expect(detail!.messages.map((m) => m.content)).toEqual(["second", "premier"]);
    expect(detail!.quotes.map((q) => q.version)).toEqual([3, 2, 1]);
    expect(detail!.assignee).toMatchObject({ id: user.id, fullName: "Sam Employé" });
  });

  it("sans assignation → assignee null ; listes vides", async () => {
    const lead = await insertLead(t.db);
    const detail = await getLeadDetail(t.db, lead.id);
    expect(detail).toMatchObject({ assignee: null, events: [], messages: [], quotes: [] });
  });

  it("demande inconnue ou identifiant mal formé → null", async () => {
    expect(await getLeadDetail(t.db, "00000000-0000-4000-8000-000000000000")).toBeNull();
    expect(await getLeadDetail(t.db, "abc")).toBeNull();
  });
});
