import { describe, expect, it } from "vitest";
import { cleanPostcodeText, cleanRawLocation, isUniqueViolation } from "./utils";

describe("cleanRawLocation / cleanPostcodeText", () => {
  it("retire les espaces superflus, borne les longueurs, vide → null", () => {
    expect(cleanRawLocation({ address: "  2  rue   Paul Doumer ", postcode: "77 000", city: " Melun " })).toEqual({
      addressRaw: "2 rue Paul Doumer",
      postcode: "77000",
      city: "Melun",
    });
    expect(cleanRawLocation({ address: "   ", postcode: "", city: null })).toEqual({
      addressRaw: null,
      postcode: null,
      city: null,
    });
    expect(cleanRawLocation({})).toEqual({ addressRaw: null, postcode: null, city: null });
    expect(cleanRawLocation({ address: "x".repeat(600), city: "y".repeat(150) })).toMatchObject({
      addressRaw: "x".repeat(500),
      city: "y".repeat(100),
    });
  });

  it("valeurs non textuelles (entrée non validée) : ignorées", () => {
    expect(cleanRawLocation({ address: 42, postcode: 77000, city: { nom: "Melun" } })).toEqual({
      addressRaw: null,
      postcode: null,
      city: null,
    });
  });

  it("code postal : 5 chiffres compactés, autre format conservé tel quel", () => {
    expect(cleanPostcodeText("77 000")).toBe("77000");
    expect(cleanPostcodeText(" 77000 ")).toBe("77000");
    expect(cleanPostcodeText("SW1A 1AA")).toBe("SW1A 1AA");
    expect(cleanPostcodeText("77")).toBe("77");
    expect(cleanPostcodeText("  ")).toBeNull();
    expect(cleanPostcodeText(undefined)).toBeNull();
  });
});

describe("isUniqueViolation", () => {
  const pgError = (extra: Record<string, unknown> = {}) => Object.assign(new Error("duplicate key"), { code: "23505", ...extra });

  it("reconnaît le code Postgres 23505, y compris enveloppé par Drizzle (cause)", () => {
    expect(isUniqueViolation(pgError())).toBe(true);
    expect(isUniqueViolation(new Error("Failed query", { cause: pgError() }))).toBe(true);
    expect(isUniqueViolation(new Error("a", { cause: new Error("b", { cause: pgError() }) }))).toBe(true);
  });

  it("autres erreurs : faux", () => {
    expect(isUniqueViolation(new Error("boom"))).toBe(false);
    expect(isUniqueViolation(Object.assign(new Error("fk"), { code: "23503" }))).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation("23505")).toBe(false);
    expect(isUniqueViolation({ code: 23505 })).toBe(false);
  });

  it("contrainte précise : nom donné par postgres-js (constraint_name) ou PGlite (constraint)", () => {
    const name = "contacts_email_normalized_uq";
    expect(isUniqueViolation(pgError({ constraint_name: name }), name)).toBe(true);
    expect(isUniqueViolation(pgError({ constraint: name }), name)).toBe(true);
    expect(isUniqueViolation(pgError({ constraint_name: "leads_source_ref_uq" }), name)).toBe(false);
    expect(isUniqueViolation(pgError({ constraint: "users_email_uq" }), name)).toBe(false);
    // Nom inconnu du pilote : on ne peut pas exclure la contrainte attendue.
    expect(isUniqueViolation(pgError(), name)).toBe(true);
  });

  it("chaîne de causes cyclique : pas de boucle infinie", () => {
    const a: Error & { cause?: unknown } = new Error("a");
    const b: Error & { cause?: unknown } = new Error("b");
    a.cause = b;
    b.cause = a;
    expect(isUniqueViolation(a)).toBe(false);
  });
});
