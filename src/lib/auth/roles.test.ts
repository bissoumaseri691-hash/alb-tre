import { describe, expect, it } from "vitest";
import { USER_ROLES } from "@/lib/domain";
import { PERMISSIONS, ROLE_PERMISSIONS, can, canAccessLead, canEditLead, type Permission } from "./roles";

const OWNER = { id: "11111111-1111-4111-8111-111111111111", role: "proprietaire" as const };
const EMPLOYEE = { id: "22222222-2222-4222-8222-222222222222", role: "employe" as const };
const OTHER_EMPLOYEE_ID = "33333333-3333-4333-8333-333333333333";

/** Matrice attendue, écrite à la main à partir de la SPEC (« Rôles »). */
const EXPECTED: Record<"proprietaire" | "employe", Record<Permission, boolean>> = {
  proprietaire: {
    "leads:view_all": true,
    "leads:view_assigned": true,
    "leads:edit": true,
    "leads:assign": true,
    "approvals:decide": true,
    "settings:edit": true,
    "pricing:edit": true,
    "agents:toggle": true,
    "templates:approve": true,
    "ads:decide": true,
    "jobs:manage": true,
    "contacts:rgpd": true,
    "leads:create": true,
    "agenda:manage": true,
  },
  employe: {
    "leads:view_all": false,
    "leads:view_assigned": true,
    "leads:edit": true,
    "leads:assign": false,
    "approvals:decide": false,
    "settings:edit": false,
    "pricing:edit": false,
    "agents:toggle": false,
    "templates:approve": false,
    "ads:decide": false,
    "jobs:manage": true,
    "contacts:rgpd": false,
    "leads:create": true,
    "agenda:manage": true,
  },
};

describe("matrice des permissions", () => {
  it("la matrice attendue couvre exactement toutes les permissions et tous les rôles", () => {
    for (const role of USER_ROLES) {
      expect(Object.keys(EXPECTED[role]).sort()).toEqual([...PERMISSIONS].sort());
    }
    expect(Object.keys(ROLE_PERMISSIONS).sort()).toEqual([...USER_ROLES].sort());
  });

  for (const role of USER_ROLES) {
    for (const permission of PERMISSIONS) {
      const expected = EXPECTED[role][permission];
      it(`${role} ${expected ? "peut" : "ne peut pas"} : ${permission}`, () => {
        expect(can({ role }, permission)).toBe(expected);
      });
    }
  }

  it("l'employé ne peut ni modifier la grille, ni valider une pub ou un budget, ni les réglages", () => {
    for (const p of [
      "settings:edit",
      "pricing:edit",
      "approvals:decide",
      "ads:decide",
      "agents:toggle",
      "templates:approve",
      "leads:assign",
      "leads:view_all",
    ] as const) {
      expect(can(EMPLOYEE, p)).toBe(false);
    }
  });

  it("un rôle inconnu (donnée corrompue) n'a aucun droit", () => {
    const corrupted = { role: "admin" } as unknown as { role: "employe" };
    for (const p of PERMISSIONS) expect(can(corrupted, p)).toBe(false);
  });
});

describe("canAccessLead / canEditLead", () => {
  it("le propriétaire accède à tous les leads, assignés ou non", () => {
    expect(canAccessLead(OWNER, { assignedTo: null })).toBe(true);
    expect(canAccessLead(OWNER, { assignedTo: EMPLOYEE.id })).toBe(true);
    expect(canAccessLead(OWNER, { assignedTo: OWNER.id })).toBe(true);
    expect(canEditLead(OWNER, { assignedTo: OTHER_EMPLOYEE_ID })).toBe(true);
  });

  it("l'employé n'accède qu'aux leads qui lui sont assignés", () => {
    expect(canAccessLead(EMPLOYEE, { assignedTo: EMPLOYEE.id })).toBe(true);
    expect(canAccessLead(EMPLOYEE, { assignedTo: OTHER_EMPLOYEE_ID })).toBe(false);
    expect(canAccessLead(EMPLOYEE, { assignedTo: null })).toBe(false);
  });

  it("l'employé ne modifie que ses leads", () => {
    expect(canEditLead(EMPLOYEE, { assignedTo: EMPLOYEE.id })).toBe(true);
    expect(canEditLead(EMPLOYEE, { assignedTo: OTHER_EMPLOYEE_ID })).toBe(false);
    expect(canEditLead(EMPLOYEE, { assignedTo: null })).toBe(false);
  });
});
