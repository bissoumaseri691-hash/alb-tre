/**
 * Agenda de l'équipe (src/lib/agenda) : créneaux en heure de Paris, chevauchements (rendez-vous et
 * interventions de la même personne), confirmation « enregistrer quand même », droits des
 * employés et des assistants à distance, lien vers la demande montré seulement à qui y a accès.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leadEvents } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import {
  AgendaError,
  addDays,
  createAppointment,
  findConflicts,
  hasUpcomingAppointment,
  listAgenda,
  listLeadAppointments,
  mondayOf,
  overlaps,
  parseSlot,
  setAppointmentStatus,
  updateAppointment,
  weekRange,
  type AppointmentInput,
} from "@/lib/agenda";
import { insertLead, insertUser } from "@/lib/crm/test-fixtures";
import { createJob } from "@/lib/jobs";
import { seedDefaultSettings } from "@/lib/settings";

const TZ = "Europe/Paris";

function slot(date: string, start: string, end: string): { startsAt: Date; endsAt: Date } {
  const parsed = parseSlot({ date, start, end }, TZ);
  if ("error" in parsed) throw new Error(parsed.error);
  return parsed;
}

describe("dates de l'agenda (pures)", () => {
  it("heure murale de Paris → instant, en hiver comme en été", () => {
    expect(slot("2026-12-08", "09:00", "10:30")).toEqual({ startsAt: new Date("2026-12-08T08:00:00Z"), endsAt: new Date("2026-12-08T09:30:00Z") });
    expect(slot("2026-07-08", "09:00", "10:00").startsAt).toEqual(new Date("2026-07-08T07:00:00Z"));
  });

  it("refuse une date impossible, une heure mal formée, une fin avant le début", () => {
    expect(parseSlot({ date: "2026-02-30", start: "09:00", end: "10:00" }, TZ)).toMatchObject({ field: "date" });
    expect(parseSlot({ date: "2026-12-08", start: "9h", end: "10:00" }, TZ)).toMatchObject({ field: "debut" });
    expect(parseSlot({ date: "2026-12-08", start: "10:00", end: "10:00" }, TZ)).toMatchObject({ field: "fin" });
  });

  it("semaines du lundi au dimanche, y compris au passage à l'heure d'été", () => {
    expect(mondayOf("2026-12-07")).toBe("2026-12-07");
    expect(mondayOf("2026-12-13")).toBe("2026-12-07");
    expect(mondayOf("2027-01-01")).toBe("2026-12-28");
    expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
    const week = weekRange("2026-03-23", TZ);
    expect(week.days).toEqual(["2026-03-23", "2026-03-24", "2026-03-25", "2026-03-26", "2026-03-27", "2026-03-28", "2026-03-29"]);
    expect(week.to.getTime() - week.from.getTime()).toBe(7 * 86_400_000 - 3_600_000);
  });

  it("deux créneaux bout à bout ne se chevauchent pas", () => {
    expect(overlaps(slot("2026-12-08", "09:00", "10:00"), slot("2026-12-08", "10:00", "11:00"))).toBe(false);
    expect(overlaps(slot("2026-12-08", "09:00", "10:01"), slot("2026-12-08", "10:00", "11:00"))).toBe(true);
  });
});

describe("rendez-vous en base", () => {
  let t: TestDb;
  let owner: { id: string; role: "proprietaire" };
  let assistant: { id: string; role: "employe" };
  let other: { id: string; role: "employe" };

  beforeAll(async () => {
    t = await createTestDb();
    await seedDefaultSettings(t.db);
    owner = { id: (await insertUser(t.db, { role: "proprietaire", fullName: "Bissouma" })).id, role: "proprietaire" };
    assistant = { id: (await insertUser(t.db, { role: "employe", fullName: "Awa (assistante)" })).id, role: "employe" };
    other = { id: (await insertUser(t.db, { role: "employe", fullName: "Karim" })).id, role: "employe" };
  });
  afterAll(async () => t?.close());

  function input(date: string, start: string, end: string, extra: Partial<AppointmentInput> = {}): AppointmentInput {
    return { kind: "visite", title: "Visite pour devis", ...slot(date, start, end), assigneeId: owner.id, leadId: null, place: "Melun", notes: null, ...extra };
  }

  it("note un rendez-vous et l'inscrit dans l'historique de la demande", async () => {
    const lead = await insertLead(t.db);
    const result = await createAppointment(t.db, owner, input("2026-12-08", "09:00", "10:00", { leadId: lead.id }));
    expect(result.kind).toBe("ok");
    const events = await t.db.select().from(leadEvents).where(and(eq(leadEvents.leadId, lead.id), eq(leadEvents.type, "rdv_planifie")));
    expect(events).toHaveLength(1);
    expect(events[0].data).toMatchObject({ type: "visite", chevauchement: false });
    expect(await listLeadAppointments(t.db, lead.id)).toMatchObject([{ title: "Visite pour devis", assigneeName: "Bissouma" }]);
  });

  it("un assistant ne réserve pas deux fois la même personne sans le confirmer", async () => {
    await createAppointment(t.db, owner, input("2026-12-09", "14:00", "15:00"));
    const clash = await createAppointment(t.db, assistant, input("2026-12-09", "14:30", "15:30", { kind: "appel", title: "Rappel M. Martin" }));
    expect(clash.kind).toBe("conflicts");
    if (clash.kind === "conflicts") expect(clash.conflicts.map((c) => c.label)).toEqual(["Visite chez le client : Visite pour devis"]);
    // Autre personne au même moment, ou créneau bout à bout : rien à signaler.
    expect((await createAppointment(t.db, assistant, input("2026-12-09", "14:30", "15:30", { assigneeId: other.id }))).kind).toBe("ok");
    expect((await createAppointment(t.db, assistant, input("2026-12-09", "15:00", "15:30"))).kind).toBe("ok");
    // Confirmé : enregistré quand même.
    expect((await createAppointment(t.db, assistant, input("2026-12-09", "14:30", "15:30"), { force: true })).kind).toBe("ok");
  });

  it("un rendez-vous annulé libère le créneau", async () => {
    const first = await createAppointment(t.db, owner, input("2026-12-10", "08:00", "09:00"));
    if (first.kind !== "ok") throw new Error("attendu : ok");
    expect((await createAppointment(t.db, owner, input("2026-12-10", "08:30", "09:00"))).kind).toBe("conflicts");
    await setAppointmentStatus(t.db, owner, first.appointment.id, "annule");
    expect((await createAppointment(t.db, owner, input("2026-12-10", "08:30", "09:00"))).kind).toBe("ok");
  });

  it("une intervention planifiée bloque aussi l'agenda de son équipe (durée par défaut 2 h)", async () => {
    const lead = await insertLead(t.db);
    await createJob(t.db, { leadId: lead.id, scheduledAt: slot("2026-12-11", "10:00", "10:01").startsAt, teamUserIds: [other.id], userId: owner.id });
    const during = slot("2026-12-11", "11:00", "11:30");
    expect(await findConflicts(t.db, { assigneeId: other.id, ...during })).toMatchObject([{ source: "intervention", label: "Intervention" }]);
    expect(await findConflicts(t.db, { assigneeId: other.id, ...slot("2026-12-11", "12:00", "12:30") })).toEqual([]);
    expect(await findConflicts(t.db, { assigneeId: owner.id, ...during })).toEqual([]);
  });

  it("un employé modifie ses rendez-vous, pas ceux des autres ; il ne lie pas une demande qui n'est pas la sienne", async () => {
    const byAssistant = await createAppointment(t.db, assistant, input("2026-12-14", "09:00", "10:00"));
    const byOwner = await createAppointment(t.db, owner, input("2026-12-14", "11:00", "12:00"));
    if (byAssistant.kind !== "ok" || byOwner.kind !== "ok") throw new Error("attendu : ok");
    const moved = await updateAppointment(t.db, assistant, byAssistant.appointment.id, input("2026-12-14", "09:30", "10:30"));
    expect(moved.kind).toBe("ok");
    await expect(updateAppointment(t.db, other, byOwner.appointment.id, input("2026-12-14", "13:00", "14:00"))).rejects.toThrow(AgendaError);
    await expect(setAppointmentStatus(t.db, other, byOwner.appointment.id, "annule")).rejects.toThrow(AgendaError);
    const notHis = await insertLead(t.db);
    await expect(createAppointment(t.db, other, input("2026-12-14", "15:00", "16:00", { leadId: notHis.id }))).rejects.toThrow("Demande introuvable.");
    const his = await insertLead(t.db, { assignedTo: other.id });
    expect((await createAppointment(t.db, other, input("2026-12-14", "15:00", "16:00", { leadId: his.id }))).kind).toBe("ok");
  });

  it("déplacer un rendez-vous lié à une demande l'inscrit dans l'historique ; il ne se chevauche pas avec lui-même", async () => {
    const lead = await insertLead(t.db);
    const created = await createAppointment(t.db, owner, input("2026-12-15", "09:00", "10:00", { leadId: lead.id }));
    if (created.kind !== "ok") throw new Error("attendu : ok");
    expect((await updateAppointment(t.db, owner, created.appointment.id, input("2026-12-15", "09:30", "10:30"))).kind).toBe("ok");
    const events = await t.db.select().from(leadEvents).where(and(eq(leadEvents.leadId, lead.id), eq(leadEvents.type, "rdv_modifie")));
    expect(events).toHaveLength(1);
  });

  it("tout le monde voit les créneaux ; le prénom et la demande seulement si on peut l'ouvrir", async () => {
    const lead = await insertLead(t.db);
    await createAppointment(t.db, owner, input("2026-12-16", "09:00", "10:00", { leadId: lead.id, title: "Visite copropriété" }));
    const week = weekRange("2026-12-14", TZ);
    const forOwner = (await listAgenda(t.db, owner, week)).find((i) => i.title === "Visite copropriété");
    const forAssistant = (await listAgenda(t.db, assistant, week)).find((i) => i.title === "Visite copropriété");
    expect(forOwner).toMatchObject({ leadHref: `/leads/${lead.id}`, firstName: "Test", canEdit: true, people: [{ name: "Bissouma" }] });
    expect(forAssistant).toMatchObject({ leadHref: null, firstName: null, canEdit: false, place: "Melun" });
    // Filtre par personne.
    expect((await listAgenda(t.db, owner, { ...week, assigneeId: other.id })).every((i) => i.people.some((p) => p.id === other.id))).toBe(true);
  });

  it("lecture pour les agents : rendez-vous prévu à venir, pas un rendez-vous passé ou annulé", async () => {
    const lead = await insertLead(t.db);
    const now = new Date("2026-12-17T12:00:00Z");
    expect(await hasUpcomingAppointment(t.db, lead.id, now)).toBe(false);
    await createAppointment(t.db, owner, input("2026-12-16", "16:00", "17:00", { leadId: lead.id }));
    expect(await hasUpcomingAppointment(t.db, lead.id, now)).toBe(false);
    const next = await createAppointment(t.db, owner, input("2026-12-18", "16:00", "17:00", { leadId: lead.id }));
    expect(await hasUpcomingAppointment(t.db, lead.id, now)).toBe(true);
    if (next.kind !== "ok") throw new Error("attendu : ok");
    await setAppointmentStatus(t.db, owner, next.appointment.id, "annule");
    expect(await hasUpcomingAppointment(t.db, lead.id, now)).toBe(false);
  });
});
