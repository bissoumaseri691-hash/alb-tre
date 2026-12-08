/**
 * « Ma journée » : qui est à appeler (même règle que l'alerte de rappel), rappels du jour ou en
 * retard, créneaux du jour ; une assistante ne voit que ce qui est à son nom.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { leads, users } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { createAppointment, setAppointmentStatus } from "@/lib/agenda";
import { ingestIncomingLead, LEAD_EVENT_TYPES, recordLeadEvent } from "@/lib/crm";
import { makeIncomingLead } from "@/lib/crm/test-fixtures";
import { loadToday, todaySummary } from "./today";

const TZ = "Europe/Paris";
// Mardi 8 décembre 2026, 11 h à Paris.
const NOW = new Date("2026-12-08T10:00:00Z");
const owner = { id: randomUUID(), role: "proprietaire" as const };
const lea = { id: randomUUID(), role: "employe" as const };
const tom = { id: randomUUID(), role: "employe" as const };

let t: TestDb;
let serial = 0;

async function newLead(p: { firstName: string; assignedTo?: string | null; minutesAgo?: number; service?: "vitres" | "canape"; source?: "site" | "meta_lead_ads" }): Promise<string> {
  const result = await ingestIncomingLead(
    t.db,
    makeIncomingLead({
      source: p.source ?? "site",
      receivedAt: new Date(NOW.getTime() - (p.minutesAgo ?? 10) * 60_000),
      // Un téléphone par demande : sinon elles seraient rattachées au même contact.
      contact: { firstName: p.firstName, lastName: "Martin", email: `c${randomUUID()}@exemple.fr`, phone: `06 98 76 54 ${String(10 + serial++).padStart(2, "0")}`, address: "5 rue de la Forêt", postcode: "77300", city: "Fontainebleau" },
      known: { service: p.service ?? "vitres", quantity: 8 },
      meta: undefined,
    }),
  );
  if (p.assignedTo !== undefined) await t.db.update(leads).set({ assignedTo: p.assignedTo }).where(eq(leads.id, result.lead.id));
  return result.lead.id;
}

function slot(startIso: string, minutes: number) {
  const startsAt = new Date(startIso);
  return { startsAt, endsAt: new Date(startsAt.getTime() + minutes * 60_000) };
}

beforeAll(async () => {
  t = await createTestDb();
  await t.db.insert(users).values([
    { id: owner.id, email: "patron@exemple.fr", role: "proprietaire", fullName: "Paul Patron" },
    { id: lea.id, email: "lea@exemple.fr", role: "employe", fullName: "Léa Petit" },
    { id: tom.id, email: "tom@exemple.fr", role: "employe", fullName: "Tom Roux" },
  ]);
});

afterAll(async () => {
  await t.close();
});

describe("ma journée", () => {
  it("à appeler : demandes jamais rappelées, la plus récente d'abord ; une assistante ne voit que les siennes", async () => {
    const fresh = await newLead({ firstName: "Camille", assignedTo: lea.id, minutesAgo: 12 });
    const older = await newLead({ firstName: "Bruno", assignedTo: lea.id, minutesAgo: 180, service: "canape" });
    const noted = await newLead({ firstName: "Nadia", assignedTo: lea.id });
    await recordLeadEvent(t.db, { leadId: noted, type: LEAD_EVENT_TYPES.noteAppel, actorType: "humain", data: { note: "Pas de réponse" } });
    const contacted = await newLead({ firstName: "Ines", assignedTo: lea.id });
    await t.db.update(leads).set({ status: "contacte" }).where(eq(leads.id, contacted));
    const forTom = await newLead({ firstName: "Hugo", assignedTo: tom.id, minutesAgo: 5 });
    const unassigned = await newLead({ firstName: "Zoé", assignedTo: null, minutesAgo: 1 });

    const mine = await loadToday(t.db, lea, NOW, TZ);
    expect(mine.today).toBe("2026-12-08");
    expect(mine.toCall.map((c) => c.id)).toEqual([fresh, older]);
    expect(mine.toCall[0].age).toMatch(/^il y a 12\smin$/);
    expect(mine.toCall[0]).toMatchObject({ firstName: "Camille", city: "Fontainebleau", href: `/leads/${fresh}/appel`, withScript: true });
    // Hors vitres : pas de script d'appel, on ouvre la fiche.
    expect(mine.toCall[1]).toMatchObject({ firstName: "Bruno", href: `/leads/${older}`, withScript: false });
    expect(mine.toCallTotal).toBe(2);

    // Le propriétaire voit toutes les demandes en attente, assignées ou non.
    const all = await loadToday(t.db, owner, NOW, TZ);
    expect(all.toCall.map((c) => c.id)).toEqual([unassigned, forTom, fresh, older]);
    // Une assistante sans demande : liste vide, jamais celles des autres.
    expect((await loadToday(t.db, { id: randomUUID(), role: "employe" }, NOW, TZ)).toCall).toEqual([]);
  });

  it("rappels du jour ou en retard, créneaux du jour, compte du lendemain ; seulement à son nom", async () => {
    const leadId = await newLead({ firstName: "Sarah", assignedTo: lea.id });
    const base = { assigneeId: lea.id, leadId: null, place: null, notes: null };
    // Rappel d'hier resté à faire, rappel d'aujourd'hui 15 h (pas encore l'heure), rappel fait ce matin.
    await createAppointment(t.db, lea, { ...base, kind: "appel", title: "Rappeler Sarah", leadId, ...slot("2026-12-07T15:00:00Z", 15) }, { now: NOW });
    await createAppointment(t.db, lea, { ...base, kind: "appel", title: "Rappeler M. Leroy", ...slot("2026-12-08T14:00:00Z", 15) }, { now: NOW });
    const done = await createAppointment(t.db, lea, { ...base, kind: "appel", title: "Rappel du matin", ...slot("2026-12-08T08:00:00Z", 15) }, { now: NOW });
    if (done.kind !== "ok") throw new Error("créneau refusé");
    await setAppointmentStatus(t.db, lea, done.appointment.id, "fait", NOW);
    // Visite cet après-midi, rendez-vous demain, rappel de demain, créneau d'un collègue aujourd'hui.
    await createAppointment(t.db, lea, { ...base, kind: "visite", title: "Visite Durand", place: "Melun", ...slot("2026-12-08T13:00:00Z", 45) }, { now: NOW });
    await createAppointment(t.db, lea, { ...base, kind: "rendez_vous", title: "Point d'équipe", ...slot("2026-12-09T09:00:00Z", 30) }, { now: NOW });
    await createAppointment(t.db, lea, { ...base, kind: "appel", title: "Rappel de demain", ...slot("2026-12-09T10:00:00Z", 15) }, { now: NOW });
    await createAppointment(t.db, tom, { ...base, assigneeId: tom.id, kind: "visite", title: "Visite de Tom", ...slot("2026-12-08T13:00:00Z", 45) }, { now: NOW });

    const day = await loadToday(t.db, lea, NOW, TZ);
    expect(day.callbacks.map((c) => [c.title, c.overdue, c.isToday])).toEqual([
      ["Rappeler Sarah", true, false],
      ["Rappeler M. Leroy", false, true],
    ]);
    // Le rappel lié à une demande qu'elle peut ouvrir mène à la fiche.
    expect(day.callbacks[0]).toMatchObject({ leadHref: `/leads/${leadId}`, firstName: "Sarah" });
    expect(day.agenda.map((a) => [a.title, a.status])).toEqual([
      ["Rappel du matin", "fait"],
      ["Visite Durand", "prevu"],
    ]);
    expect(day.tomorrowCount).toBe(2);
    expect(todaySummary(day)).toBe(`${day.toCallTotal} demandes à appeler, 2 rappels à passer et 2 créneaux dans l'agenda aujourd'hui.`);

    const other = await loadToday(t.db, tom, NOW, TZ);
    expect(other.callbacks).toEqual([]);
    expect(other.agenda.map((a) => a.title)).toEqual(["Visite de Tom"]);
  });

  it("résumé : accords, et rien quand la journée est vide", () => {
    expect(todaySummary({ toCallTotal: 0, callbacks: [], agenda: [] })).toBeNull();
    expect(todaySummary({ toCallTotal: 1, callbacks: [], agenda: [] })).toBe("1 demande à appeler aujourd'hui.");
  });
});
