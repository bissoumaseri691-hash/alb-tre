import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  computeAppSecretProof,
  computeMetaSignatureHeader,
  timingSafeEqualStrings,
  verifyMetaSignature,
} from "./signature";

const SECRET = "app-secret-de-test-0123456789abcdef";
const BODY = JSON.stringify({
  object: "page",
  entry: [{ id: "1234567890", time: 1762675200, changes: [{ field: "leadgen", value: { leadgen_id: "1234567890123456" } }] }],
});

function sign(body: string, secret = SECRET): string {
  return `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
}

describe("verifyMetaSignature", () => {
  it("accepte une signature valide (HMAC-SHA256 du corps brut, préfixe sha256=)", () => {
    expect(verifyMetaSignature(BODY, sign(BODY), SECRET)).toBe(true);
    expect(computeMetaSignatureHeader(BODY, SECRET)).toBe(sign(BODY));
  });

  it("accepte l'hexadécimal en majuscules et les espaces autour de l'en-tête", () => {
    const header = sign(BODY);
    const upper = `sha256=${header.slice(7).toUpperCase()}`;
    expect(verifyMetaSignature(BODY, upper, SECRET)).toBe(true);
    expect(verifyMetaSignature(BODY, `  ${header} `, SECRET)).toBe(true);
  });

  it("refuse une signature calculée avec un autre secret", () => {
    expect(verifyMetaSignature(BODY, sign(BODY, "un-autre-secret"), SECRET)).toBe(false);
  });

  it("refuse un corps modifié d'un seul caractère", () => {
    const header = sign(BODY);
    expect(verifyMetaSignature(BODY.replace("leadgen", "leadgeN"), header, SECRET)).toBe(false);
  });

  it("refuse un corps re-sérialisé (l'unicode échappé par Meta change les octets)", () => {
    const raw = '{"object":"page","entry":[{"changes":[{"field":"leadgen","value":{"leadgen_id":"1","nom":"H\\u00e9l\\u00e8ne"}}]}]}';
    const header = sign(raw);
    expect(verifyMetaSignature(raw, header, SECRET)).toBe(true);
    expect(verifyMetaSignature(JSON.stringify(JSON.parse(raw)), header, SECRET)).toBe(false);
  });

  it("refuse un en-tête absent, vide ou mal formé", () => {
    expect(verifyMetaSignature(BODY, null, SECRET)).toBe(false);
    expect(verifyMetaSignature(BODY, "", SECRET)).toBe(false);
    const hex = sign(BODY).slice(7);
    expect(verifyMetaSignature(BODY, hex, SECRET)).toBe(false); // sans préfixe
    expect(verifyMetaSignature(BODY, `sha1=${hex}`, SECRET)).toBe(false); // ancien en-tête X-Hub-Signature
    expect(verifyMetaSignature(BODY, `sha256=${hex.slice(0, 62)}zz`, SECRET)).toBe(false); // non hexadécimal
  });

  it("refuse une signature de longueur différente sans lever d'exception", () => {
    const hex = sign(BODY).slice(7);
    expect(() => verifyMetaSignature(BODY, `sha256=${hex.slice(0, 40)}`, SECRET)).not.toThrow();
    expect(verifyMetaSignature(BODY, `sha256=${hex.slice(0, 40)}`, SECRET)).toBe(false);
    expect(verifyMetaSignature(BODY, `sha256=${hex}00`, SECRET)).toBe(false);
  });

  it("refuse tout si le secret est vide", () => {
    expect(verifyMetaSignature(BODY, sign(BODY, ""), "")).toBe(false);
  });
});

describe("timingSafeEqualStrings", () => {
  it("compare des chaînes de longueurs quelconques", () => {
    expect(timingSafeEqualStrings("jeton-de-verification", "jeton-de-verification")).toBe(true);
    expect(timingSafeEqualStrings("jeton", "jeton-plus-long")).toBe(false);
    expect(timingSafeEqualStrings("", "x")).toBe(false);
    expect(timingSafeEqualStrings("é", "é")).toBe(true);
  });
});

describe("computeAppSecretProof", () => {
  it("HMAC-SHA256 hexadécimal du jeton avec l'App Secret", () => {
    const expected = createHmac("sha256", SECRET).update("jeton-page").digest("hex");
    expect(computeAppSecretProof("jeton-page", SECRET)).toBe(expected);
    expect(expected).toMatch(/^[0-9a-f]{64}$/);
  });
});
