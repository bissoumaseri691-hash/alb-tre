import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import { leadEvents, leads } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { ACTOR_TYPES, LEAD_STATUSES, type ActorType, type LeadStatus } from "@/lib/domain";
import {
  ALLOWED_TRANSITIONS,
  allowedNextStatuses,
  canTransition,
  changeLeadStatus,
  CrmValidationError,
  InvalidTransitionError,
  LeadNotFoundError,
  type ChangeLeadStatusParams,
} from "@/lib/crm";
import { insertLead } from "./test-fixtures";

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
});

afterAll(async () => {
  await t.close();
});

/** Transitions attendues, recopiées de la SPEC (« Statuts d'une demande ») indépendamment du code. */
const EXPECTED: Record<LeadStatus, LeadStatus[]> = {
  nouveau: ["a_completer", "qualifie", "rejete"],
  a_completer: ["qualifie", "rejete"],
  qualifie: ["devis_a_valider", "a_completer", "contacte", "perdu", "rejete"],
  devis_a_valider: ["devis_valide", "qualifie", "perdu", "rejete"],
  devis_valide: ["contacte", "signe", "perdu", "rejete"],
  contacte: ["visite_prevue", "devis_a_valider", "signe", "perdu", "rejete"],
  visite_prevue: ["contacte", "devis_a_valider", "signe", "perdu", "rejete"],
  signe: [],
  perdu: ["qualifie", "contacte"],
  rejete: ["qualifie", "contacte"],
};
const TERMINAL: LeadStatus[] = ["signe", "perdu", "rejete"];

function expectedAllowed(from: LeadStatus, to: LeadStatus, actor: ActorType): boolean {
  if (!EXPECTED[from].includes(to)) return false;
  return TERMINAL.includes(from) ? actor === "humain" : true;
}

/** Paramètres valides (motif fourni quand il est obligatoire). */
function paramsFor(leadId: string, to: LeadStatus, actorType: ActorType): ChangeLeadStatusParams {
  return {
    leadId,
    to,
    actorType,
    actorId: actorType === "humain" ? "00000000-0000-4000-8000-000000000001" : "collecte",
    ...(to === "rejete" ? { rejectionReason: "hors_zone" as const } : {}),
    ...(to === "perdu" ? { lossReason: "prix" as const } : {}),
  };
}

describe("ALLOWED_TRANSITIONS / canTransition", () => {
  it("correspond exactement à la SPEC", () => {
    for (const s of LEAD_STATUSES) expect([...ALLOWED_TRANSITIONS[s]].sort(), s).toEqual([...EXPECTED[s]].sort());
  });

  it("toutes les paires (de, vers, auteur)", () => {
    for (const from of LEAD_STATUSES) {
      for (const to of LEAD_STATUSES) {
        for (const actor of ACTOR_TYPES) {
          expect(canTransition(from, to, actor), `${from} → ${to} (${actor})`).toBe(expectedAllowed(from, to, actor));
        }
      }
    }
  });

  it("rejeté est possible depuis tout statut non terminal", () => {
    for (const from of LEAD_STATUSES.filter((s) => !TERMINAL.includes(s))) {
      expect(canTransition(from, "rejete", "agent"), from).toBe(true);
    }
  });

  it("allowedNextStatuses : réouverture proposée aux humains seulement", () => {
    expect(allowedNextStatuses("perdu", "agent")).toEqual([]);
    expect(allowedNextStatuses("perdu", "humain")).toEqual(["qualifie", "contacte"]);
    expect(allowedNextStatuses("signe", "humain")).toEqual([]);
  });
});

describe("changeLeadStatus — chaque transition, en base", () => {
  for (const from of LEAD_STATUSES) {
    for (const to of LEAD_STATUSES) {
      if (from === to) continue;
      for (const actor of ["agent", "humain"] as const) {
        const allowed = expectedAllowed(from, to, actor);
        it(`${from} → ${to} (${actor}) : ${allowed ? "autorisé" : "refusé"}`, async () => {
          const lead = await insertLead(t.db, {
            status: from,
            rejectionReason: from === "rejete" ? "spam" : null,
            lossReason: from === "perdu" ? "delai" : null,
            closedAt: TERMINAL.includes(from) ? new Date("2026-10-01T00:00:00Z") : null,
          });
          const call = changeLeadStatus(t.db, paramsFor(lead.id, to, actor));
          if (allowed) {
            const updated = await call;
            expect(updated.status).toBe(to);
            const events = await t.db.select().from(leadEvents).where(eq(leadEvents.leadId, lead.id));
            expect(events).toHaveLength(1);
            expect(events[0]).toMatchObject({ type: "statut_change", actorType: actor, data: { from, to } });
          } else {
            await expect(call).rejects.toBeInstanceOf(InvalidTransitionError);
            const [after] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
            expect(after.status).toBe(from);
            expect(await t.db.select().from(leadEvents).where(eq(leadEvents.leadId, lead.id))).toHaveLength(0);
          }
        });
      }
    }
  }
});

describe("changeLeadStatus — motifs, dates, réouverture", () => {
  it("« rejeté » exige un motif de rejet (message clair en français)", async () => {
    const lead = await insertLead(t.db, { status: "nouveau" });
    const err = await changeLeadStatus(t.db, { leadId: lead.id, to: "rejete", actorType: "agent" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InvalidTransitionError);
    expect((err as Error).message).toMatch(/motif de rejet est obligatoire/);
    expect((err as Error).message).toContain("hors zone");
  });

  it("« perdu » exige un motif de perte", async () => {
    const lead = await insertLead(t.db, { status: "contacte" });
    const err = await changeLeadStatus(t.db, { leadId: lead.id, to: "perdu", actorType: "humain" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InvalidTransitionError);
    expect((err as Error).message).toMatch(/motif de perte est obligatoire/);
  });

  it("motif inconnu → refusé par la validation", async () => {
    const lead = await insertLead(t.db, { status: "nouveau" });
    await expect(
      changeLeadStatus(t.db, { leadId: lead.id, to: "rejete", rejectionReason: "pas_envie" as never, actorType: "agent" }),
    ).rejects.toBeInstanceOf(CrmValidationError);
  });

  it("rejet : motif, précision et date de clôture enregistrés ; événement complet", async () => {
    const lead = await insertLead(t.db, { status: "nouveau" });
    const now = new Date("2026-11-09T12:00:00Z");
    const updated = await changeLeadStatus(t.db, {
      leadId: lead.id,
      to: "rejete",
      rejectionReason: "candidature",
      detail: "  Recherche un emploi d'agent d'entretien  ",
      actorType: "agent",
      actorId: "collecte",
      now,
    });
    expect(updated).toMatchObject({
      status: "rejete",
      rejectionReason: "candidature",
      lossReason: null,
      statusReasonDetail: "Recherche un emploi d'agent d'entretien",
    });
    expect(updated.closedAt?.toISOString()).toBe(now.toISOString());
    const [event] = await t.db.select().from(leadEvents).where(eq(leadEvents.leadId, lead.id));
    expect(event).toMatchObject({
      type: "statut_change",
      actorType: "agent",
      actorId: "collecte",
      data: {
        from: "nouveau",
        to: "rejete",
        rejectionReason: "candidature",
        lossReason: null,
        detail: "Recherche un emploi d'agent d'entretien",
      },
    });
  });

  it("un motif hors sujet n'est pas enregistré (motif de perte lors d'un rejet)", async () => {
    const lead = await insertLead(t.db, { status: "qualifie" });
    const updated = await changeLeadStatus(t.db, {
      leadId: lead.id,
      to: "rejete",
      rejectionReason: "spam",
      lossReason: "prix",
      actorType: "humain",
    });
    expect(updated).toMatchObject({ rejectionReason: "spam", lossReason: null });
  });

  it("entrée en « qualifié » : qualifiedAt renseigné", async () => {
    const lead = await insertLead(t.db, { status: "a_completer" });
    const now = new Date("2026-11-09T13:00:00Z");
    const updated = await changeLeadStatus(t.db, { leadId: lead.id, to: "qualifie", actorType: "agent", now });
    expect(updated.qualifiedAt?.toISOString()).toBe(now.toISOString());
    expect(updated.closedAt).toBeNull();
  });

  it("requalification : qualifiedAt garde la date de la PREMIÈRE qualification", async () => {
    const lead = await insertLead(t.db, { status: "nouveau" });
    const first = new Date("2026-11-02T09:00:00Z");
    const qualified = await changeLeadStatus(t.db, { leadId: lead.id, to: "qualifie", actorType: "agent", now: first });
    expect(qualified.qualifiedAt?.toISOString()).toBe(first.toISOString());

    // Aller-retour par « devis à valider ».
    await changeLeadStatus(t.db, { leadId: lead.id, to: "devis_a_valider", actorType: "agent", now: new Date("2026-11-03T09:00:00Z") });
    const back = await changeLeadStatus(t.db, {
      leadId: lead.id,
      to: "qualifie",
      actorType: "humain",
      now: new Date("2026-11-04T09:00:00Z"),
    });
    expect(back.status).toBe("qualifie");
    expect(back.qualifiedAt?.toISOString()).toBe(first.toISOString());

    // Perdue puis rouverte par une personne : la date d'origine est toujours là.
    await changeLeadStatus(t.db, { leadId: lead.id, to: "perdu", lossReason: "prix", actorType: "humain", now: new Date("2026-11-05T09:00:00Z") });
    const reopened = await changeLeadStatus(t.db, {
      leadId: lead.id,
      to: "qualifie",
      actorType: "humain",
      now: new Date("2026-11-20T09:00:00Z"),
    });
    expect(reopened).toMatchObject({ status: "qualifie", closedAt: null });
    expect(reopened.qualifiedAt?.toISOString()).toBe(first.toISOString());
  });

  it("qualifiedAt reste vide tant que la demande n'a jamais été qualifiée, et n'est pas effacé ensuite", async () => {
    const lead = await insertLead(t.db, { status: "nouveau" });
    const rejected = await changeLeadStatus(t.db, { leadId: lead.id, to: "rejete", rejectionReason: "spam", actorType: "agent" });
    expect(rejected.qualifiedAt).toBeNull();
    // Rouverte directement en « contacté » : jamais passée par « qualifié ».
    const contacted = await changeLeadStatus(t.db, { leadId: lead.id, to: "contacte", actorType: "humain" });
    expect(contacted.qualifiedAt).toBeNull();

    const other = await insertLead(t.db, { status: "nouveau" });
    const at = new Date("2026-11-06T09:00:00Z");
    await changeLeadStatus(t.db, { leadId: other.id, to: "qualifie", actorType: "agent", now: at });
    const lost = await changeLeadStatus(t.db, { leadId: other.id, to: "perdu", lossReason: "delai", actorType: "humain" });
    expect(lost.qualifiedAt?.toISOString()).toBe(at.toISOString());
  });

  it("réouverture par un humain : closedAt et motifs effacés", async () => {
    const lead = await insertLead(t.db, { status: "nouveau" });
    await changeLeadStatus(t.db, {
      leadId: lead.id,
      to: "rejete",
      rejectionReason: "hors_zone",
      detail: "Commune à 40 km",
      actorType: "agent",
    });
    const reopened = await changeLeadStatus(t.db, {
      leadId: lead.id,
      to: "qualifie",
      actorType: "humain",
      actorId: "00000000-0000-4000-8000-000000000001",
    });
    expect(reopened).toMatchObject({
      status: "qualifie",
      rejectionReason: null,
      lossReason: null,
      statusReasonDetail: null,
      closedAt: null,
    });
    expect(reopened.qualifiedAt).not.toBeNull();

    const lost = await changeLeadStatus(t.db, { leadId: lead.id, to: "perdu", lossReason: "concurrent", actorType: "humain" });
    expect(lost.closedAt).not.toBeNull();
    const back = await changeLeadStatus(t.db, { leadId: lead.id, to: "contacte", actorType: "humain" });
    expect(back).toMatchObject({ status: "contacte", lossReason: null, closedAt: null });
  });

  it("réouverture par un agent ou le système : refusée avec un message explicite", async () => {
    const lead = await insertLead(t.db, { status: "perdu", lossReason: "prix" });
    for (const actorType of ["agent", "systeme"] as const) {
      const err = await changeLeadStatus(t.db, { leadId: lead.id, to: "qualifie", actorType }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(InvalidTransitionError);
      expect((err as Error).message).toMatch(/ne peut être rouverte que par une personne/);
      expect(err).toMatchObject({ from: "perdu", to: "qualifie" });
    }
  });

  it("« signé » est définitif, même pour un humain", async () => {
    const lead = await insertLead(t.db, { status: "signe" });
    const err = await changeLeadStatus(t.db, { leadId: lead.id, to: "contacte", actorType: "humain" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InvalidTransitionError);
    expect((err as Error).message).toMatch(/signée est définitive/);
  });

  it("même statut : sans effet (idempotent), aucun événement", async () => {
    const lead = await insertLead(t.db, { status: "qualifie" });
    const same = await changeLeadStatus(t.db, { leadId: lead.id, to: "qualifie", actorType: "agent" });
    expect(same.updatedAt.getTime()).toBe(lead.updatedAt.getTime());
    expect(await t.db.select().from(leadEvents).where(eq(leadEvents.leadId, lead.id))).toHaveLength(0);
  });

  it("demande inconnue ou identifiant mal formé → LeadNotFoundError", async () => {
    await expect(
      changeLeadStatus(t.db, { leadId: "00000000-0000-4000-8000-000000000000", to: "qualifie", actorType: "agent" }),
    ).rejects.toBeInstanceOf(LeadNotFoundError);
    await expect(changeLeadStatus(t.db, { leadId: "42", to: "qualifie", actorType: "agent" })).rejects.toBeInstanceOf(
      LeadNotFoundError,
    );
  });

  it("dans une transaction englobante : annulé avec elle (point de sauvegarde)", async () => {
    const lead = await insertLead(t.db, { status: "nouveau" });
    await expect(
      t.db.transaction(async (tx) => {
        await changeLeadStatus(tx, { leadId: lead.id, to: "qualifie", actorType: "agent" });
        throw new Error("échec plus loin dans l'étape");
      }),
    ).rejects.toThrow("échec plus loin");
    const [after] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
    expect(after.status).toBe("nouveau");
    expect(await t.db.select().from(leadEvents).where(eq(leadEvents.leadId, lead.id))).toHaveLength(0);
  });

  it("changements simultanés : chaque changement est validé sur le statut réel (historique cohérent)", async () => {
    const lead = await insertLead(t.db, { status: "a_completer" });
    const attempts: ChangeLeadStatusParams[] = [
      { leadId: lead.id, to: "qualifie", actorType: "agent" },
      { leadId: lead.id, to: "rejete", rejectionReason: "spam", actorType: "agent" },
      { leadId: lead.id, to: "devis_a_valider", actorType: "agent" },
      { leadId: lead.id, to: "a_completer", actorType: "agent" },
      { leadId: lead.id, to: "contacte", actorType: "agent" },
    ];
    const results = await Promise.allSettled(attempts.map((p) => changeLeadStatus(t.db, p)));
    for (const r of results) {
      if (r.status === "rejected") expect(r.reason).toBeInstanceOf(InvalidTransitionError);
    }

    const events = await t.db
      .select()
      .from(leadEvents)
      .where(eq(leadEvents.leadId, lead.id))
      .orderBy(asc(leadEvents.createdAt));
    let current: LeadStatus = "a_completer";
    for (const e of events) {
      const { from, to } = e.data as { from: LeadStatus; to: LeadStatus };
      expect(from).toBe(current);
      expect(canTransition(from, to, "agent")).toBe(true);
      current = to;
    }
    const [after] = await t.db.select().from(leads).where(eq(leads.id, lead.id));
    expect(after.status).toBe(current);
  });
});
