import { afterEach, describe, expect, it, vi } from "vitest";
import { __resetEnvForTests } from "@/lib/env";
import {
  createUnavailableSupabaseClient,
  E2E_SUPABASE_UNAVAILABLE,
  getE2eUserId,
  resolveE2eUserId,
} from "./e2e";

const USER_ID = "0a7f3c1e-1111-4111-8111-111111111111";

const NODE_ENVS = ["production", "development", "test", undefined, null, "", "Production", " production "] as const;
const APP_ENVS = ["development", "test", "staging", "production", undefined, null, "", "TEST", "test "] as const;
const USER_IDS = [USER_ID, USER_ID.toUpperCase(), undefined, null, "", "   ", "pas-un-uuid", "1", `${USER_ID}x`] as const;

const isUuid = (v: unknown) => typeof v === "string" && /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);

describe("resolveE2eUserId — table de vérité", () => {
  it("toutes les combinaisons : actif UNIQUEMENT hors production, avec APP_ENV=test et un identifiant", () => {
    let active = 0;
    for (const nodeEnv of NODE_ENVS) {
      for (const appEnv of APP_ENVS) {
        for (const e2eUserId of USER_IDS) {
          const result = resolveE2eUserId({ nodeEnv, appEnv, e2eUserId });
          const isProductionBuild = typeof nodeEnv === "string" && nodeEnv.trim().toLowerCase() === "production";
          const expected = !isProductionBuild && appEnv === "test" && isUuid(e2eUserId) ? e2eUserId : null;
          expect(result, JSON.stringify({ nodeEnv, appEnv, e2eUserId })).toBe(expected);
          if (result !== null) active += 1;
        }
      }
    }
    // 5 valeurs de NODE_ENV hors production × APP_ENV=test × 2 identifiants valides.
    expect(active).toBe(10);
    expect(NODE_ENVS.length * APP_ENVS.length * USER_IDS.length).toBe(648);
  });

  it("build de production : jamais, même avec APP_ENV=test et un identifiant", () => {
    expect(resolveE2eUserId({ nodeEnv: "production", appEnv: "test", e2eUserId: USER_ID })).toBeNull();
    for (const appEnv of APP_ENVS) {
      expect(resolveE2eUserId({ nodeEnv: "production", appEnv, e2eUserId: USER_ID }), String(appEnv)).toBeNull();
    }
  });

  it("staging et production (APP_ENV) : jamais, même en dehors d'un build de production", () => {
    for (const nodeEnv of ["development", "test", undefined] as const) {
      expect(resolveE2eUserId({ nodeEnv, appEnv: "staging", e2eUserId: USER_ID })).toBeNull();
      expect(resolveE2eUserId({ nodeEnv, appEnv: "production", e2eUserId: USER_ID })).toBeNull();
    }
    expect(resolveE2eUserId({ nodeEnv: "production", appEnv: "staging", e2eUserId: USER_ID })).toBeNull();
    expect(resolveE2eUserId({ nodeEnv: "production", appEnv: "production", e2eUserId: USER_ID })).toBeNull();
  });

  it("développement avec APP_ENV=development (valeur par défaut) : jamais", () => {
    expect(resolveE2eUserId({ nodeEnv: "development", appEnv: "development", e2eUserId: USER_ID })).toBeNull();
    expect(resolveE2eUserId({ nodeEnv: "development", appEnv: undefined, e2eUserId: USER_ID })).toBeNull();
  });

  it("sans identifiant, ou identifiant mal formé : jamais", () => {
    for (const e2eUserId of [undefined, null, "", "   ", "pas-un-uuid", "admin", "' or 1=1 --"]) {
      expect(resolveE2eUserId({ nodeEnv: "development", appEnv: "test", e2eUserId }), String(e2eUserId)).toBeNull();
    }
  });

  it("actif : `next dev` ou Vitest, APP_ENV=test et identifiant défini → l'identifiant", () => {
    expect(resolveE2eUserId({ nodeEnv: "development", appEnv: "test", e2eUserId: USER_ID })).toBe(USER_ID);
    expect(resolveE2eUserId({ nodeEnv: "test", appEnv: "test", e2eUserId: USER_ID })).toBe(USER_ID);
    expect(resolveE2eUserId({ nodeEnv: "development", appEnv: "test", e2eUserId: ` ${USER_ID} ` })).toBe(USER_ID);
  });
});

describe("getE2eUserId — lecture de l'environnement", () => {
  function setEnv(vars: { NODE_ENV?: string; APP_ENV?: string; E2E_AUTH_USER_ID?: string }) {
    vi.stubEnv("NODE_ENV", vars.NODE_ENV);
    vi.stubEnv("APP_ENV", vars.APP_ENV);
    vi.stubEnv("E2E_AUTH_USER_ID", vars.E2E_AUTH_USER_ID);
    __resetEnvForTests();
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    __resetEnvForTests();
  });

  it("par défaut (aucun identifiant) : inactif", () => {
    setEnv({ NODE_ENV: "test", APP_ENV: "test" });
    expect(getE2eUserId()).toBeNull();
  });

  it("hors production + APP_ENV=test + identifiant : actif", () => {
    setEnv({ NODE_ENV: "development", APP_ENV: "test", E2E_AUTH_USER_ID: USER_ID });
    expect(getE2eUserId()).toBe(USER_ID);
    setEnv({ NODE_ENV: "test", APP_ENV: "test", E2E_AUTH_USER_ID: USER_ID });
    expect(getE2eUserId()).toBe(USER_ID);
  });

  it("NODE_ENV=production : inactif, sans même lire les autres variables", () => {
    setEnv({ NODE_ENV: "production", APP_ENV: "test", E2E_AUTH_USER_ID: USER_ID });
    expect(getE2eUserId()).toBeNull();
    // Variables invalides : env() lèverait une erreur si elle était appelée.
    setEnv({ NODE_ENV: "production", APP_ENV: "n-importe-quoi", E2E_AUTH_USER_ID: "pas-un-uuid" });
    expect(getE2eUserId()).toBeNull();
  });

  it("APP_ENV autre que test : inactif", () => {
    for (const appEnv of ["development", "staging", "production"]) {
      setEnv({ NODE_ENV: "development", APP_ENV: appEnv, E2E_AUTH_USER_ID: USER_ID });
      expect(getE2eUserId(), appEnv).toBeNull();
    }
    // APP_ENV absent : valeur par défaut « development ».
    setEnv({ NODE_ENV: "development", E2E_AUTH_USER_ID: USER_ID });
    expect(getE2eUserId()).toBeNull();
  });

  it("identifiant mal formé : refusé au chargement de l'environnement (nom de variable seulement)", () => {
    setEnv({ NODE_ENV: "development", APP_ENV: "test", E2E_AUTH_USER_ID: "pas-un-uuid" });
    expect(() => getE2eUserId()).toThrow(/E2E_AUTH_USER_ID/);
    expect(() => getE2eUserId()).not.toThrow(/pas-un-uuid/);
  });
});

describe("createUnavailableSupabaseClient", () => {
  type FakeClient = { auth: { getClaims(): Promise<unknown> }; from(table: string): unknown };

  it("toute utilisation lève une erreur explicite (aucun appel à Supabase possible)", () => {
    const client = createUnavailableSupabaseClient<FakeClient>();
    expect(() => client.auth).toThrow(E2E_SUPABASE_UNAVAILABLE);
    expect(() => client.from("leads")).toThrow(E2E_SUPABASE_UNAVAILABLE);
  });

  it("peut être renvoyé par une fonction asynchrone et inspecté sans erreur", async () => {
    const client = createUnavailableSupabaseClient<FakeClient>();
    const context = await Promise.resolve({ supabase: client });
    expect(context.supabase).toBe(client);
    expect(await Promise.resolve(client)).toBe(client);
    expect(JSON.stringify({ supabase: client })).toBe('{"supabase":{}}');
  });
});
