import { describe, expect, it } from "vitest";
import { evaluateAccess, requiresMfa } from "./access";
import type { CurrentUser } from "./types";

function user(role: CurrentUser["role"], aal: CurrentUser["aal"]): CurrentUser {
  return { id: "11111111-1111-4111-8111-111111111111", email: "x@exemple.fr", role, fullName: null, aal };
}

describe("evaluateAccess", () => {
  it("sans utilisateur : connexion, avec retour vers la page demandée", () => {
    expect(evaluateAccess(null)).toEqual({ kind: "login", to: "/connexion" });
    expect(evaluateAccess(null, { suivant: "/leads/1" })).toEqual({
      kind: "login",
      to: "/connexion?suivant=%2Fleads%2F1",
    });
    expect(evaluateAccess(null, { suivant: "https://evil.example" })).toEqual({ kind: "login", to: "/connexion" });
  });

  it("le propriétaire sans aal2 n'atteint jamais le tableau de bord", () => {
    expect(evaluateAccess(user("proprietaire", "aal1"))).toEqual({ kind: "mfa" });
    expect(evaluateAccess(user("proprietaire", "aal1"), { ownerOnly: true })).toEqual({ kind: "mfa" });
    expect(requiresMfa(user("proprietaire", "aal1"))).toBe(true);
  });

  it("le propriétaire en aal2 passe partout", () => {
    const owner = user("proprietaire", "aal2");
    expect(evaluateAccess(owner)).toEqual({ kind: "allow", user: owner });
    expect(evaluateAccess(owner, { ownerOnly: true })).toEqual({ kind: "allow", user: owner });
    expect(requiresMfa(owner)).toBe(false);
  });

  it("l'employé accède au tableau de bord (aal1 suffit) mais pas aux pages propriétaire", () => {
    const employee = user("employe", "aal1");
    expect(evaluateAccess(employee)).toEqual({ kind: "allow", user: employee });
    expect(evaluateAccess(employee, { ownerOnly: true })).toEqual({ kind: "forbidden", to: "/pipeline" });
    expect(evaluateAccess(user("employe", "aal2"), { ownerOnly: true })).toEqual({
      kind: "forbidden",
      to: "/pipeline",
    });
    expect(requiresMfa(employee)).toBe(false);
  });
});
