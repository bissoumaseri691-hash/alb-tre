import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createTestDb, type TestDb } from "@/db/testing";
import { approvals, leads, settings } from "@/db/schema";
import type { Db } from "@/db/types";
import { PERMISSIONS } from "@/lib/auth/roles";
import type { CurrentUser } from "@/lib/auth/types";
import { insertLead, insertUser } from "@/lib/crm/test-fixtures";
import { SETTINGS_DEFAULTS, setSetting } from "@/lib/settings";
import { DEFAULT_BRAND_COLOR } from "@/components/dashboard/brand";

/** Erreur de redirection telle que la lève `requireUser()` quand personne n'est connecté. */
class FakeRedirect extends Error {
  digest = "NEXT_REDIRECT;replace;/connexion;307;";
}

const state = vi.hoisted(() => ({
  db: null as unknown,
  user: null as unknown,
  connectionCalls: 0,
  dbCalls: 0,
}));

vi.mock("@/db", () => ({
  getDb: () => {
    state.dbCalls += 1;
    if (!state.db) throw new Error("base de test non initialisée");
    return state.db;
  },
}));

// Session injectée : la politique d'accès (roles.ts) reste la vraie.
vi.mock("@/lib/auth", async () => {
  const roles = await import("@/lib/auth/roles");
  const requireUser = async () => {
    if (!state.user) throw new FakeRedirect("NEXT_REDIRECT");
    return state.user;
  };
  return { ...roles, requireUser, requireOwner: requireUser };
});

vi.mock("next/server", () => ({
  connection: async () => {
    state.connectionCalls += 1;
  },
}));

const {
  DASHBOARD_HOME,
  INVALID_FORM_MESSAGE,
  actionError,
  actionErrorFromZod,
  actionOk,
  countPendingApprovals,
  findAccessibleLead,
  getDashboardContext,
  loadDashboardContext,
  permissionsOf,
  requireLeadAccess,
  requirePermission,
  zodFieldErrors,
} = await import("./context");
type Context = typeof import("./context");

let t: TestDb;
let db: Db;
let owner: CurrentUser;
let employee: CurrentUser;
let otherEmployee: CurrentUser;

function asCurrentUser(row: { id: string; email: string; role: CurrentUser["role"]; fullName: string | null }): CurrentUser {
  return { id: row.id, email: row.email, role: row.role, fullName: row.fullName, aal: row.role === "proprietaire" ? "aal2" : "aal1" };
}

/** Résumé de l'erreur de contrôle levée par `redirect()` ou `notFound()` de Next.js. */
async function controlFlow(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (typeof error === "object" && error !== null && "digest" in error && typeof error.digest === "string") {
      return error.digest;
    }
    throw error;
  }
  throw new Error("aucune redirection ni 404 : la fonction a rendu la main");
}

async function addApproval(objectId: string, status: (typeof approvals.$inferInsert)["status"] = "en_attente") {
  await db.insert(approvals).values({
    type: "message",
    objectType: "message",
    objectId,
    summary: "Message à valider",
    proposedBy: "collecte",
    status,
  });
}

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  state.db = db;
  owner = asCurrentUser(await insertUser(db, { role: "proprietaire", email: "dirigeant@exemple.fr", fullName: "Dominique Durand" }));
  employee = asCurrentUser(await insertUser(db, { role: "employe", email: "sacha@exemple.fr", fullName: "Sacha Petit" }));
  otherEmployee = asCurrentUser(await insertUser(db, { role: "employe", email: "alex@exemple.fr", fullName: "Alex Roux" }));
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  await db.delete(approvals);
  await db.delete(leads);
  await db.delete(settings);
  state.user = null;
  state.connectionCalls = 0;
  state.dbCalls = 0;
});

describe("permissionsOf", () => {
  it("propriétaire : tous les droits ; employé : ses cinq droits", () => {
    expect(permissionsOf({ role: "proprietaire" })).toEqual([...PERMISSIONS]);
    expect(permissionsOf({ role: "employe" })).toEqual(["leads:view_assigned", "leads:edit", "jobs:manage", "leads:create", "agenda:manage"]);
  });
});

describe("countPendingApprovals", () => {
  it("ne compte que les validations en attente", async () => {
    expect(await countPendingApprovals(db)).toBe(0);
    await addApproval("m1");
    await addApproval("m2");
    await addApproval("m3", "valide");
    await addApproval("m4", "refuse");
    await addApproval("m5", "annule");
    await addApproval("m6", "modifie");
    const pending = await countPendingApprovals(db);
    expect(pending).toBe(2);
    expect(typeof pending).toBe("number");
  });
});

describe("loadDashboardContext", () => {
  it("sans réglage en base : valeurs par défaut (simulation activée, couleur neutre)", async () => {
    const context = await loadDashboardContext(db, owner);
    expect(context).toEqual({
      user: owner,
      permissions: [...PERMISSIONS],
      company: { nom: SETTINGS_DEFAULTS.societe.nom, couleurPrincipale: DEFAULT_BRAND_COLOR },
      simulationGlobale: true,
      pendingApprovals: 0,
    });
  });

  it("lit le nom, la couleur validée et le mode simulation dans les réglages", async () => {
    await setSetting(db, "societe", { ...SETTINGS_DEFAULTS.societe, nom: "  Nettoyage Test ", couleurPrincipale: "#1E3A8A" }, owner.id);
    await setSetting(db, "agents", { ...SETTINGS_DEFAULTS.agents, simulationGlobale: false }, owner.id);
    const context = await loadDashboardContext(db, owner);
    expect(context.company).toEqual({ nom: "Nettoyage Test", couleurPrincipale: "#1e3a8a" });
    expect(context.simulationGlobale).toBe(false);
  });

  it("couleur invalide en base : couleur neutre par défaut, jamais la valeur brute", async () => {
    await setSetting(
      db,
      "societe",
      { ...SETTINGS_DEFAULTS.societe, nom: "Nettoyage Test", couleurPrincipale: "red; background:url(https://x.example)" },
      owner.id,
    );
    const context = await loadDashboardContext(db, owner);
    expect(context.company.couleurPrincipale).toBe(DEFAULT_BRAND_COLOR);
  });

  it("propriétaire : nombre de validations en attente", async () => {
    await addApproval("m1");
    await addApproval("m2");
    await addApproval("m3", "valide");
    expect((await loadDashboardContext(db, owner)).pendingApprovals).toBe(2);
  });

  it("employé : ses droits seulement, et la file de validation ne lui est pas comptée", async () => {
    await addApproval("m1");
    const context = await loadDashboardContext(db, employee);
    expect(context.user).toEqual(employee);
    expect(context.permissions).toEqual(["leads:view_assigned", "leads:edit", "jobs:manage", "leads:create", "agenda:manage"]);
    expect(context.pendingApprovals).toBe(0);
    // Le bandeau de simulation concerne tout le monde.
    expect(context.simulationGlobale).toBe(true);
  });

  it("réglage invalide en base : erreur explicite (aucune valeur métier devinée)", async () => {
    await db.insert(settings).values({ key: "agents", value: { simulationGlobale: "peut-être" } });
    await expect(loadDashboardContext(db, owner)).rejects.toThrow(/Réglage « agents » invalide/);
  });
});

describe("getDashboardContext", () => {
  it("rend le contexte de l'utilisateur connecté, à la requête uniquement", async () => {
    state.user = owner;
    await addApproval("m1");
    const context = await getDashboardContext();
    expect(state.connectionCalls).toBe(1);
    expect(context.user).toEqual(owner);
    expect(context.pendingApprovals).toBe(1);
    expect(context.company.couleurPrincipale).toBe(DEFAULT_BRAND_COLOR);
  });

  it("personne n'est connecté : la redirection de requireUser() remonte, la base n'est pas lue", async () => {
    expect(await controlFlow(getDashboardContext())).toMatch(/^NEXT_REDIRECT;/);
    expect(state.dbCalls).toBe(0);
  });
});

describe("findAccessibleLead", () => {
  it("propriétaire : toute demande, assignée ou non", async () => {
    const free = await insertLead(db);
    const assigned = await insertLead(db, { assignedTo: employee.id });
    expect((await findAccessibleLead(db, owner, free.id))?.id).toBe(free.id);
    expect((await findAccessibleLead(db, owner, assigned.id))?.id).toBe(assigned.id);
  });

  it("employé : uniquement les demandes qui lui sont assignées", async () => {
    const mine = await insertLead(db, { assignedTo: employee.id });
    const theirs = await insertLead(db, { assignedTo: otherEmployee.id });
    const free = await insertLead(db);
    expect((await findAccessibleLead(db, employee, mine.id))?.id).toBe(mine.id);
    expect(await findAccessibleLead(db, employee, theirs.id)).toBeNull();
    expect(await findAccessibleLead(db, employee, free.id)).toBeNull();
  });

  it("identifiant inconnu ou mal formé : null, sans erreur SQL", async () => {
    await insertLead(db);
    const malformed = [
      "0b6f2c3e-1111-4111-8111-111111111111",
      "pas-un-uuid",
      "",
      "1; drop table leads",
      "0b6f2c3e-1111-4111-8111-111111111111' or '1'='1",
      null,
      undefined,
      42,
      {},
      new File(["x"], "piege.txt"),
    ];
    for (const id of malformed) {
      expect(await findAccessibleLead(db, owner, id)).toBeNull();
    }
    expect(await db.select().from(leads)).toHaveLength(1);
  });

  it("accepte un identifiant en majuscules", async () => {
    const lead = await insertLead(db);
    expect((await findAccessibleLead(db, owner, lead.id.toUpperCase()))?.id).toBe(lead.id);
  });
});

describe("requireLeadAccess", () => {
  it("rend l'utilisateur, la demande et le droit de modification", async () => {
    const lead = await insertLead(db, { assignedTo: employee.id });
    state.user = employee;
    const access = await requireLeadAccess(lead.id);
    expect(access.user).toEqual(employee);
    expect(access.lead.id).toBe(lead.id);
    expect(access.lead.assignedTo).toBe(employee.id);
    expect(access.canEdit).toBe(true);

    state.user = owner;
    expect((await requireLeadAccess(lead.id)).canEdit).toBe(true);
  });

  it("accepte directement une valeur de formulaire", async () => {
    const lead = await insertLead(db);
    state.user = owner;
    const form = new FormData();
    form.set("leadId", lead.id);
    expect((await requireLeadAccess(form.get("leadId"))).lead.id).toBe(lead.id);
    expect(await controlFlow(requireLeadAccess(form.get("absent")))).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
  });

  it("404 pour une demande d'un collègue, non assignée, inconnue ou mal formée", async () => {
    const theirs = await insertLead(db, { assignedTo: otherEmployee.id });
    const free = await insertLead(db);
    state.user = employee;
    for (const id of [theirs.id, free.id, "0b6f2c3e-1111-4111-8111-111111111111", "pas-un-uuid"]) {
      expect(await controlFlow(requireLeadAccess(id))).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    }
  });

  it("personne n'est connecté : redirection AVANT toute lecture de la demande", async () => {
    const lead = await insertLead(db);
    expect(await controlFlow(requireLeadAccess(lead.id))).toMatch(/^NEXT_REDIRECT;/);
    expect(state.dbCalls).toBe(0);
  });
});

describe("requirePermission", () => {
  it("rend l'utilisateur quand son rôle a le droit", async () => {
    state.user = owner;
    expect(await requirePermission("settings:edit")).toEqual(owner);
    state.user = employee;
    expect(await requirePermission("jobs:manage")).toEqual(employee);
    expect(await requirePermission("leads:edit")).toEqual(employee);
  });

  it("renvoie au pipeline quand le droit manque", async () => {
    state.user = employee;
    expect(DASHBOARD_HOME).toBe("/pipeline");
    for (const permission of ["settings:edit", "approvals:decide", "agents:toggle", "pricing:edit", "leads:view_all"] as const) {
      expect(await controlFlow(requirePermission(permission))).toMatch(/^NEXT_REDIRECT;[^;]+;\/pipeline;/);
    }
  });

  it("personne n'est connecté : redirection de requireUser()", async () => {
    expect(await controlFlow(requirePermission("jobs:manage"))).toBe("NEXT_REDIRECT;replace;/connexion;307;");
  });
});

describe("résultat des actions serveur", () => {
  it("actionOk : { ok: true } avec un message facultatif", () => {
    expect(actionOk()).toEqual({ ok: true });
    expect(Object.keys(actionOk())).toEqual(["ok"]);
    expect(actionOk("Note enregistrée.")).toEqual({ ok: true, message: "Note enregistrée." });
  });

  it("actionError : { ok: false, error } avec des erreurs par champ facultatives", () => {
    expect(actionError("Demande introuvable.")).toEqual({ ok: false, error: "Demande introuvable." });
    expect(Object.keys(actionError("x", {}))).toEqual(["ok", "error"]);
    expect(actionError("À corriger.", { surfaceM2: "Surface invalide." })).toEqual({
      ok: false,
      error: "À corriger.",
      fieldErrors: { surfaceM2: "Surface invalide." },
    });
  });

  it("le résultat est sérialisable tel quel (réponse d'une action serveur)", () => {
    const result = actionError("À corriger.", { note: "La note est vide." });
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    expect(Object.getPrototypeOf(result.fieldErrors)).toBe(Object.prototype);
  });

  it("zodFieldErrors : premier message de chaque champ", () => {
    const Schema = z.object({
      note: z.string().min(1, "La note est vide.").max(3, "Note trop longue."),
      surfaceM2: z.number("Surface attendue.").positive("Surface invalide."),
      adresse: z.object({ codePostal: z.string().regex(/^\d{5}$/, "Code postal à 5 chiffres.") }),
      toString: z.string("Texte attendu."),
    });
    const parsed = Schema.safeParse({ note: "", surfaceM2: "abc", adresse: { codePostal: "77" }, toString: 1 });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(zodFieldErrors(parsed.error)).toEqual({
      note: "La note est vide.",
      surfaceM2: "Surface attendue.",
      adresse: "Code postal à 5 chiffres.",
      toString: "Texte attendu.",
    });
  });

  it("zodFieldErrors : ignore les erreurs sans champ", () => {
    const Schema = z.object({ a: z.string(), b: z.string() }).refine((v) => v.a === v.b, "Les deux valeurs diffèrent.");
    const parsed = Schema.safeParse({ a: "1", b: "2" });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(zodFieldErrors(parsed.error)).toEqual({});
    expect(actionErrorFromZod(parsed.error, "Les deux valeurs diffèrent.")).toEqual({
      ok: false,
      error: "Les deux valeurs diffèrent.",
    });
  });

  it("actionErrorFromZod : message général par défaut et erreurs par champ", () => {
    const parsed = z.object({ note: z.string().min(1, "La note est vide.") }).safeParse({ note: "" });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(actionErrorFromZod(parsed.error)).toEqual({
      ok: false,
      error: INVALID_FORM_MESSAGE,
      fieldErrors: { note: "La note est vide." },
    });
  });
});

// ---------------------------------------------------------------------------
// Contrat de typage (vérifié par `pnpm typecheck`) : la forme promise aux pages.
// ---------------------------------------------------------------------------

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
function assertType<T extends true>(): T | void {}

assertType<
  Same<
    import("./context").ActionResult,
    { ok: true; message?: string } | { ok: false; error: string; fieldErrors?: Record<string, string> }
  >
>();
assertType<
  Same<
    import("./context").DashboardContext,
    {
      user: CurrentUser;
      permissions: import("@/lib/auth/roles").Permission[];
      company: { nom: string; couleurPrincipale: string };
      simulationGlobale: boolean;
      pendingApprovals: number;
    }
  >
>();
assertType<Same<ReturnType<Context["getDashboardContext"]>, Promise<import("./context").DashboardContext>>>();
assertType<Same<Parameters<Context["requirePermission"]>, [permission: import("@/lib/auth/roles").Permission]>>();
assertType<Same<ReturnType<Context["requirePermission"]>, Promise<CurrentUser>>>();
assertType<
  Same<
    Awaited<ReturnType<Context["requireLeadAccess"]>>,
    { user: CurrentUser; lead: import("@/db/schema").Lead; canEdit: boolean }
  >
>();
