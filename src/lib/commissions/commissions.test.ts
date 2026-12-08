/**
 * Rémunération des assistantes : calcul entier, somme acquise à la première prestation effectuée
 * (une seule fois par demande), cloisonnement entre assistantes, sommes notées payées.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { commissions, contacts, leadEvents, leads, quotes } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { insertContact, insertLead, insertUser } from "@/lib/crm/test-fixtures";
import { addJobPhotos, completeJob, createJob } from "@/lib/jobs";
import { seedDefaultSettings, updateSetting } from "@/lib/settings";
import { COMMISSION_EVENT_TYPE, commissionFor, loadCommissions, markCommissionsPaid } from "./index";

const RULES = { tauxBp: 1000, seuilGrosChantierCents: 200_00, tauxGrosChantierBp: 1300 };
const NOW = new Date("2026-12-08T10:00:00Z");

let t: TestDb;
let owner: { id: string; role: "proprietaire" };
let lea: { id: string; role: "employe" };
let tom: { id: string; role: "employe" };

const setActive = (active: boolean) => updateSetting(t.db, "remuneration", null, (v) => ({ ...v, ...RULES, active }));

/** Demande suivie par `assignedTo`, avec un devis validé de `htCents` (ou sans devis). */
async function leadWithQuote(p: { assignedTo: string | null; htCents: number | null; city?: string }) {
  const contact = await insertContact(t.db, { firstName: "Camille", email: `c${Math.random().toString(36).slice(2, 10)}@exemple.fr` });
  const lead = await insertLead(t.db, { contactId: contact.id, status: "devis_valide", service: "vitres", city: p.city ?? "Melun", assignedTo: p.assignedTo });
  if (p.htCents !== null) {
    await t.db.insert(quotes).values({ leadId: lead.id, version: 1, inputs: {}, status: "valide", totalHtCents: p.htCents, finalHtCents: p.htCents, totalTtcCents: p.htCents });
  }
  return lead;
}

async function planned(leadId: string, at: Date = NOW) {
  return createJob(t.db, { leadId, scheduledAt: at, teamUserIds: [owner.id], userId: owner.id, now: NOW });
}

async function done(leadId: string, at: Date = NOW) {
  const job = await planned(leadId, at);
  await addJobPhotos(t.db, { jobId: job.id, moment: "apres", paths: [`interventions/${job.id}/apres/a.jpg`] });
  await completeJob(t.db, { jobId: job.id, userId: owner.id, now: at });
  return job;
}

const rowsFor = (leadId: string) => t.db.select().from(commissions).where(eq(commissions.leadId, leadId));

beforeAll(async () => {
  t = await createTestDb();
  await seedDefaultSettings(t.db);
  owner = { id: (await insertUser(t.db, { role: "proprietaire" })).id, role: "proprietaire" };
  lea = { id: (await insertUser(t.db, { role: "employe", fullName: "Léa Petit" })).id, role: "employe" };
  tom = { id: (await insertUser(t.db, { role: "employe", fullName: "Tom Roux" })).id, role: "employe" };
});

afterAll(async () => {
  await t.close();
});

describe("calcul", () => {
  it("taux courant sous le seuil, taux gros chantier à partir du seuil, arrondi au centime", () => {
    expect(commissionFor(90_00, RULES)).toEqual({ rateBp: 1000, amountCents: 9_00 });
    expect(commissionFor(199_99, RULES)).toEqual({ rateBp: 1000, amountCents: 20_00 });
    expect(commissionFor(200_00, RULES)).toEqual({ rateBp: 1300, amountCents: 26_00 });
    expect(commissionFor(162_45, RULES)).toEqual({ rateBp: 1000, amountCents: 16_25 });
    expect(commissionFor(0, RULES)).toEqual({ rateBp: 0, amountCents: 0 });
    expect(commissionFor(-500, RULES)).toEqual({ rateBp: 0, amountCents: 0 });
  });
});

describe("somme acquise à la prestation effectuée", () => {
  it("rémunération désactivée : rien n'est enregistré", async () => {
    const lead = await leadWithQuote({ assignedTo: lea.id, htCents: 162_00 });
    await done(lead.id);
    expect(await rowsFor(lead.id)).toEqual([]);
    expect((await loadCommissions(t.db, lea)).active).toBe(false);
  });

  it("active : 10 % du devis pour l'assistante qui suit la demande, noté dans l'historique ; un second passage n'ajoute rien", async () => {
    await setActive(true);
    const lead = await leadWithQuote({ assignedTo: lea.id, htCents: 162_00 });
    const job = await done(lead.id);
    const [row] = await rowsFor(lead.id);
    expect(row).toMatchObject({ userId: lea.id, jobId: job.id, service: "vitres", city: "Melun", baseCents: 162_00, rateBp: 1000, amountCents: 16_20, paidAt: null });
    expect(row.earnedAt.toISOString()).toBe(NOW.toISOString());
    const events = await t.db.select().from(leadEvents).where(eq(leadEvents.leadId, lead.id));
    expect(events.find((e) => e.type === COMMISSION_EVENT_TYPE)?.data).toMatchObject({ tauxBp: 1000, montantCents: 16_20 });

    // Entretien régulier : le passage suivant est une nouvelle intervention de la même demande.
    await done(lead.id, new Date("2027-03-08T10:00:00Z"));
    expect(await rowsFor(lead.id)).toHaveLength(1);
  });

  it("gros chantier : taux majoré ; le taux est figé même si le réglage change ensuite", async () => {
    const lead = await leadWithQuote({ assignedTo: lea.id, htCents: 240_00 });
    await done(lead.id);
    await updateSetting(t.db, "remuneration", null, (v) => ({ ...v, tauxGrosChantierBp: 1500 }));
    expect((await rowsFor(lead.id))[0]).toMatchObject({ rateBp: 1300, amountCents: 31_20 });
    await setActive(true);
  });

  it("pas de somme : demande non assignée, suivie par le propriétaire, par un compte désactivé, ou sans devis chiffré", async () => {
    const former = await insertUser(t.db, { role: "employe", active: false });
    for (const p of [
      { assignedTo: null, htCents: 120_00 },
      { assignedTo: owner.id, htCents: 120_00 },
      { assignedTo: former.id, htCents: 120_00 },
      { assignedTo: lea.id, htCents: null },
    ]) {
      const lead = await leadWithQuote(p);
      await done(lead.id);
      expect(await rowsFor(lead.id), JSON.stringify(p)).toEqual([]);
    }
  });

  it("la somme reste due si le client fait effacer ses données", async () => {
    const lead = await leadWithQuote({ assignedTo: tom.id, htCents: 100_00, city: "Fontainebleau" });
    await done(lead.id);
    const [before] = await rowsFor(lead.id);
    await t.db.delete(leads).where(eq(leads.id, lead.id));
    await t.db.delete(contacts).where(eq(contacts.id, lead.contactId));
    const [after] = await t.db.select().from(commissions).where(eq(commissions.id, before.id));
    expect(after).toMatchObject({ userId: tom.id, leadId: null, jobId: null, amountCents: 10_00, city: "Fontainebleau" });
  });
});

describe("ce que chacun voit", () => {
  it("à venir pour une intervention planifiée (une fois par demande), acquis, payé ; chacun ne voit que ses sommes", async () => {
    const upcoming = await leadWithQuote({ assignedTo: lea.id, htCents: 300_00 });
    const first = await planned(upcoming.id, new Date("2026-12-10T09:00:00Z"));
    await planned(upcoming.id, new Date("2027-03-10T09:00:00Z"));

    const mine = await loadCommissions(t.db, lea);
    expect(mine.people.map((p) => p.name)).toEqual(["Léa Petit"]);
    expect(mine.people[0].pending).toEqual([
      { jobId: first.id, leadId: upcoming.id, service: "vitres", city: "Melun", scheduledAt: new Date("2026-12-10T09:00:00Z"), baseCents: 300_00, rateBp: 1300, amountCents: 39_00 },
    ]);
    // Acquis plus haut : 16,20 € et 31,20 €.
    expect(mine.people[0].totals).toEqual({ pendingCents: 39_00, dueCents: 47_40, paidCents: 0 });
    expect(mine.people[0].earned.map((e) => e.amountCents).sort()).toEqual([16_20, 31_20]);

    const his = await loadCommissions(t.db, tom);
    expect(his.people.map((p) => p.name)).toEqual(["Tom Roux"]);
    expect(his.people[0].totals).toEqual({ pendingCents: 0, dueCents: 10_00, paidCents: 0 });

    const all = await loadCommissions(t.db, owner);
    expect(all.people.map((p) => p.name)).toEqual(["Léa Petit", "Tom Roux"]);
  });

  it("le propriétaire note les sommes dues comme payées ; une assistante ne le peut pas", async () => {
    await expect(markCommissionsPaid(t.db, lea, lea.id, NOW)).rejects.toThrow("réservée au propriétaire");
    expect(await markCommissionsPaid(t.db, owner, lea.id, NOW)).toEqual({ count: 2, totalCents: 47_40 });
    const mine = await loadCommissions(t.db, lea);
    expect(mine.people[0].totals).toEqual({ pendingCents: 39_00, dueCents: 0, paidCents: 47_40 });
    expect(mine.people[0].earned.every((e) => e.paidAt?.toISOString() === NOW.toISOString())).toBe(true);
    // Rien à noter une seconde fois, et les sommes de Tom ne sont pas touchées.
    expect(await markCommissionsPaid(t.db, owner, lea.id, NOW)).toEqual({ count: 0, totalCents: 0 });
    expect((await loadCommissions(t.db, tom)).people[0].totals.dueCents).toBe(10_00);
  });
});
