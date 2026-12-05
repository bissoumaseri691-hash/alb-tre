/** Phase 3b — interventions : planification, accès, check-list, photos, fin (photos obligatoires). */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { jobs, leadEvents } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { insertContact, insertLead, insertUser } from "@/lib/crm/test-fixtures";
import {
  JOB_PHOTOS_MAX,
  JobError,
  addJobPhotos,
  cancelJob,
  canAccessJob,
  completeJob,
  createJob,
  getJobForUser,
  listJobsForUser,
  readChecklist,
  updateJobChecklist,
  updateJobDetails,
} from "@/lib/jobs";
import { seedDefaultSettings, SETTINGS_DEFAULTS } from "@/lib/settings";

const NOW = new Date("2026-12-05T10:00:00Z");
const TOMORROW = new Date("2026-12-06T08:00:00Z");

let t: TestDb;
let owner: { id: string; role: "proprietaire" };
let alice: { id: string; role: "employe" };
let bob: { id: string; role: "employe" };

beforeAll(async () => {
  t = await createTestDb();
  await seedDefaultSettings(t.db);
  owner = { id: (await insertUser(t.db, { role: "proprietaire" })).id, role: "proprietaire" };
  alice = { id: (await insertUser(t.db, { role: "employe", fullName: "Alice" })).id, role: "employe" };
  bob = { id: (await insertUser(t.db, { role: "employe", fullName: "Bob" })).id, role: "employe" };
});

afterAll(async () => {
  await t.close();
});

async function signedLead() {
  const contact = await insertContact(t.db, { firstName: "Léa", phone: "06 12 34 56 78" });
  return insertLead(t.db, { contactId: contact.id, status: "signe", service: "vitres", city: "Melun", addressLabel: "12 Rue des Lilas 77000 Melun" });
}

describe("planifier", () => {
  it("crée l'intervention avec la check-list des réglages et l'historique", async () => {
    const lead = await signedLead();
    const job = await createJob(t.db, { leadId: lead.id, scheduledAt: TOMORROW, teamUserIds: [alice.id], userId: owner.id, now: NOW });
    expect(job).toMatchObject({ status: "planifie", team: [alice.id], scheduledAt: TOMORROW });
    expect(readChecklist(job)).toEqual(SETTINGS_DEFAULTS.interventions.checklist.map((label) => ({ label, fait: false })));
    const events = await t.db.select().from(leadEvents).where(and(eq(leadEvents.leadId, lead.id), eq(leadEvents.type, "intervention_planifiee")));
    expect(events).toHaveLength(1);
  });

  it("refuse sans équipe, avec une personne inconnue, ou sur une demande close", async () => {
    const lead = await signedLead();
    await expect(createJob(t.db, { leadId: lead.id, scheduledAt: TOMORROW, teamUserIds: [], userId: owner.id })).rejects.toThrow("au moins une personne");
    await expect(createJob(t.db, { leadId: lead.id, scheduledAt: TOMORROW, teamUserIds: ["00000000-0000-4000-8000-000000000099"], userId: owner.id })).rejects.toThrow("n'existe pas");
    const lost = await insertLead(t.db, { status: "perdu", service: "vitres" });
    await expect(createJob(t.db, { leadId: lost.id, scheduledAt: TOMORROW, teamUserIds: [alice.id], userId: owner.id })).rejects.toThrow("close");
  });
});

describe("accès", () => {
  it("le propriétaire voit tout ; un employé, seulement ses interventions (équipe ou demande assignée)", async () => {
    const lead = await signedLead();
    const job = await createJob(t.db, { leadId: lead.id, scheduledAt: TOMORROW, teamUserIds: [alice.id], userId: owner.id, now: NOW });
    expect(canAccessJob(owner, job, lead)).toBe(true);
    expect(canAccessJob(alice, job, lead)).toBe(true);
    expect(canAccessJob(bob, job, lead)).toBe(false);
    expect(canAccessJob(bob, job, { assignedTo: bob.id })).toBe(true);
    expect(await getJobForUser(t.db, bob, job.id)).toBeNull();
    expect((await getJobForUser(t.db, alice, job.id))?.contact.firstName).toBe("Léa");
    expect((await listJobsForUser(t.db, alice, NOW)).map((j) => j.id)).toContain(job.id);
    expect((await listJobsForUser(t.db, bob, NOW)).map((j) => j.id)).not.toContain(job.id);
    expect((await listJobsForUser(t.db, owner, NOW)).map((j) => j.id)).toContain(job.id);
  });
});

describe("sur place", () => {
  it("check-list cochée (passe « en cours »), photos, accord et durée, puis fin avec photos « après »", async () => {
    const lead = await signedLead();
    const job = await createJob(t.db, { leadId: lead.id, scheduledAt: TOMORROW, teamUserIds: [alice.id], userId: owner.id, now: NOW });
    await updateJobChecklist(t.db, { jobId: job.id, doneIndexes: [0, 1] });
    let [row] = await t.db.select().from(jobs).where(eq(jobs.id, job.id));
    expect(row.status).toBe("en_cours");
    expect(readChecklist(row).filter((c) => c.fait)).toHaveLength(2);

    await expect(completeJob(t.db, { jobId: job.id, userId: alice.id })).rejects.toThrow("photo « après »");
    await addJobPhotos(t.db, { jobId: job.id, moment: "avant", paths: [`interventions/${job.id}/avant/a.jpg`] });
    await addJobPhotos(t.db, { jobId: job.id, moment: "apres", paths: [`interventions/${job.id}/apres/b.jpg`] });
    await expect(addJobPhotos(t.db, { jobId: job.id, moment: "apres", paths: ["../secret.jpg"] })).rejects.toBeInstanceOf(JobError);
    await expect(
      addJobPhotos(t.db, { jobId: job.id, moment: "apres", paths: Array.from({ length: JOB_PHOTOS_MAX }, (_, i) => `interventions/${job.id}/apres/${i}.jpg`) }),
    ).rejects.toThrow("au plus");

    await updateJobDetails(t.db, { jobId: job.id, photoReuseConsent: true, actualMinutes: 95, now: NOW });
    await completeJob(t.db, { jobId: job.id, userId: alice.id, now: NOW });
    [row] = await t.db.select().from(jobs).where(eq(jobs.id, job.id));
    expect(row).toMatchObject({ status: "termine", completedAt: NOW, photoReuseConsent: true, photoReuseConsentAt: NOW, actualMinutes: 95 });
    await expect(updateJobChecklist(t.db, { jobId: job.id, doneIndexes: [] })).rejects.toThrow("terminée");
    const done = await t.db.select().from(leadEvents).where(and(eq(leadEvents.leadId, lead.id), eq(leadEvents.type, "intervention_terminee")));
    expect(done).toHaveLength(1);
  });

  it("annuler : motif obligatoire, puis plus rien n'est modifiable", async () => {
    const lead = await signedLead();
    const job = await createJob(t.db, { leadId: lead.id, scheduledAt: TOMORROW, teamUserIds: [bob.id], userId: owner.id, now: NOW });
    await expect(cancelJob(t.db, { jobId: job.id, userId: owner.id, reason: "" })).rejects.toThrow("pourquoi");
    await cancelJob(t.db, { jobId: job.id, userId: owner.id, reason: "Client absent, à replanifier" });
    await expect(addJobPhotos(t.db, { jobId: job.id, moment: "avant", paths: ["interventions/x/avant/a.jpg"] })).rejects.toThrow("annulée");
  });
});
