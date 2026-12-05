import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createSignedToken, MAX_TOKEN_LENGTH, verifySignedToken } from "./tokens";
import { resetEnvCache, testEnvValues } from "./test-fixtures";

const NOW = new Date("2026-11-09T10:00:00Z");

beforeEach(() => {
  for (const [k, v] of Object.entries(testEnvValues())) vi.stubEnv(k, v);
  resetEnvCache();
});

afterAll(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

function b64(json: unknown): string {
  return Buffer.from(JSON.stringify(json), "utf8").toString("base64url");
}

describe("jetons signés", () => {
  it("aller-retour : la charge utile est restituée", () => {
    const token = createSignedToken({ p: "complement", l: "4b0f…", n: 3 }, 3600, NOW);
    expect(token.split(".")).toHaveLength(3);
    expect(verifySignedToken(token, NOW)).toEqual({ p: "complement", l: "4b0f…", n: 3 });
  });

  it("expire après la durée de validité", () => {
    const token = createSignedToken({ p: "x" }, 60, NOW);
    expect(verifySignedToken(token, new Date(NOW.getTime() + 59_000))).not.toBeNull();
    expect(verifySignedToken(token, new Date(NOW.getTime() + 60_000))).toBeNull();
    expect(verifySignedToken(token, new Date(NOW.getTime() + 3600_000))).toBeNull();
  });

  it("refuse une charge utile modifiée", () => {
    const token = createSignedToken({ p: "desinscription", v: "a@exemple.fr" }, 3600, NOW);
    const [, exp, sig] = token.split(".");
    const forged = `${b64({ p: "desinscription", v: "victime@exemple.fr" })}.${exp}.${sig}`;
    expect(verifySignedToken(forged, NOW)).toBeNull();
  });

  it("refuse une expiration repoussée", () => {
    const token = createSignedToken({ p: "x" }, 60, NOW);
    const [body, exp, sig] = token.split(".");
    const later = (Number.parseInt(exp, 36) + 1_000_000).toString(36);
    expect(verifySignedToken(`${body}.${later}.${sig}`, NOW)).toBeNull();
  });

  it("refuse une signature altérée, y compris sur le dernier caractère", () => {
    const token = createSignedToken({ p: "x" }, 60, NOW);
    const [body, exp, sig] = token.split(".");
    for (let i = 0; i < sig.length; i += 1) {
      const c = sig[i] === "A" ? "B" : "A";
      const tampered = `${body}.${exp}.${sig.slice(0, i)}${c}${sig.slice(i + 1)}`;
      expect(verifySignedToken(tampered, NOW)).toBeNull();
    }
    expect(verifySignedToken(`${body}.${exp}.${sig.slice(0, -1)}`, NOW)).toBeNull();
  });

  it("refuse un jeton signé avec un autre secret", () => {
    const token = createSignedToken({ p: "x" }, 60, NOW);
    vi.stubEnv("TOKEN_SIGNING_SECRET", "un-autre-secret-tout-aussi-long-0123456789");
    resetEnvCache();
    expect(verifySignedToken(token, NOW)).toBeNull();
  });

  it("refuse les entrées malformées sans lever", () => {
    for (const bad of ["", "abc", "a.b", "a.b.c.d", "é.é.é", "x".repeat(MAX_TOKEN_LENGTH + 1), "..", "a..b"]) {
      expect(verifySignedToken(bad, NOW)).toBeNull();
    }
    expect(verifySignedToken(undefined as unknown as string, NOW)).toBeNull();
  });

  it("refuse une charge utile signée mais non conforme (objet imbriqué)", async () => {
    const { createHmac } = await import("node:crypto");
    const body = b64({ p: { nested: true } });
    const exp = (Math.floor(NOW.getTime() / 1000) + 60).toString(36);
    const sig = createHmac("sha256", testEnvValues().TOKEN_SIGNING_SECRET).update(`v1.${body}.${exp}`).digest("base64url");
    expect(verifySignedToken(`${body}.${exp}.${sig}`, NOW)).toBeNull();
  });

  it("valide les paramètres de création", () => {
    expect(() => createSignedToken({ p: "x" }, 0, NOW)).toThrow();
    expect(() => createSignedToken({ p: "x" }, 1.5, NOW)).toThrow();
    expect(() => createSignedToken({ "": "x" }, 60, NOW)).toThrow();
  });

  it("exige TOKEN_SIGNING_SECRET", () => {
    vi.stubEnv("TOKEN_SIGNING_SECRET", "");
    resetEnvCache();
    expect(() => createSignedToken({ p: "x" }, 60, NOW)).toThrow(/TOKEN_SIGNING_SECRET/);
  });
});
