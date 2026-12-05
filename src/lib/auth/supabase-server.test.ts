/**
 * Câblage réel de `createSupabaseServerClient()` : la VRAIE librairie @supabase/ssr, le magasin
 * de cookies de Next remplacé par un faux, et `fetch` remplacé par un faux serveur Auth
 * (aucun réseau). Vérifie que tout cookie de session écrit par le serveur est HttpOnly.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetEnvForTests } from "@/lib/env";

type Written = { name: string; value: string; options: Record<string, unknown> | undefined };

const store = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  written: [] as Array<{ name: string; value: string; options: Record<string, unknown> | undefined }>,
  /** Simule un Server Component : l'écriture des cookies y est interdite par Next. */
  readOnly: false,
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [...store.jar.entries()].map(([name, value]) => ({ name, value })),
    set(name: string, value: string, options?: Record<string, unknown>) {
      if (store.readOnly) throw new Error("Cookies can only be modified in a Server Action or Route Handler.");
      store.written.push({ name, value, options });
      if (options?.maxAge === 0) store.jar.delete(name);
      else store.jar.set(name, value);
    },
  }),
}));

import { createSupabaseServerClient } from "./supabase-server";

const SESSION = {
  access_token: "jeton-acces-factice",
  refresh_token: "jeton-rafraichissement-factice",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  user: { id: "0a7f3c1e-1111-4111-8111-111111111111", aud: "authenticated", role: "authenticated", email: "x@exemple.fr" },
};

const requests: string[] = [];

function configure(vars: { APP_ENV: string; APP_URL: string }) {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://projet.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("APP_ENV", vars.APP_ENV);
  vi.stubEnv("APP_URL", vars.APP_URL);
  __resetEnvForTests();
}

beforeEach(() => {
  store.jar.clear();
  store.written.length = 0;
  store.readOnly = false;
  requests.length = 0;
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    requests.push(new URL(url).pathname);
    const body = url.includes("/token") ? SESSION : {};
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  __resetEnvForTests();
});

function expectAllHardened(written: Written[], secure: boolean) {
  expect(written.length).toBeGreaterThan(0);
  for (const cookie of written) {
    expect(cookie.options, cookie.name).toMatchObject({ httpOnly: true, sameSite: "lax", secure, path: "/" });
  }
}

describe("createSupabaseServerClient — cookies de session", () => {
  it("connexion en production : jeton de session HttpOnly, SameSite=Lax, Secure", async () => {
    configure({ APP_ENV: "production", APP_URL: "https://app.exemple.fr" });
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.signInWithPassword({ email: "x@exemple.fr", password: "mot-de-passe-factice" });
    expect(error).toBeNull();

    const session = store.written.filter((c) => c.name.startsWith("sb-projet-auth-token") && c.value !== "");
    expect(session.length).toBeGreaterThan(0);
    // La durée de vie fixée par la librairie est conservée.
    expect(session[0].options).toMatchObject({ maxAge: 400 * 24 * 60 * 60 });
    expectAllHardened(store.written, true);
    expect(requests).toEqual(["/auth/v1/token"]);
  });

  it("développement local (http://localhost) : HttpOnly et SameSite=Lax, sans Secure", async () => {
    configure({ APP_ENV: "development", APP_URL: "http://localhost:3000" });
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signInWithPassword({ email: "x@exemple.fr", password: "mot-de-passe-factice" });
    expectAllHardened(store.written, false);
  });

  it("staging : Secure, même avec une APP_URL locale", async () => {
    configure({ APP_ENV: "staging", APP_URL: "http://localhost:3000" });
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signInWithPassword({ email: "x@exemple.fr", password: "mot-de-passe-factice" });
    expectAllHardened(store.written, true);
  });

  it("mot de passe oublié (vérificateur PKCE) puis déconnexion : cookies et suppressions HttpOnly", async () => {
    configure({ APP_ENV: "production", APP_URL: "https://app.exemple.fr" });
    const supabase = await createSupabaseServerClient();

    await supabase.auth.resetPasswordForEmail("x@exemple.fr", { redirectTo: "https://app.exemple.fr/auth/callback" });
    expect(store.written.some((c) => c.name.includes("code-verifier"))).toBe(true);

    await supabase.auth.signInWithPassword({ email: "x@exemple.fr", password: "mot-de-passe-factice" });
    const before = store.written.length;
    await supabase.auth.signOut({ scope: "local" });
    const removals = store.written.slice(before).filter((c) => c.options?.maxAge === 0);
    expect(removals.length).toBeGreaterThan(0);
    expect([...store.jar.keys()].filter((name) => name.startsWith("sb-projet-auth-token") && !name.includes("code-verifier"))).toEqual([]);

    expectAllHardened(store.written, true);
  });

  it("Server Component (écriture des cookies interdite) : aucune erreur, rien n'est écrit", async () => {
    configure({ APP_ENV: "production", APP_URL: "https://app.exemple.fr" });
    store.readOnly = true;
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.signInWithPassword({ email: "x@exemple.fr", password: "mot-de-passe-factice" });
    expect(error).toBeNull();
    expect(store.written).toEqual([]);
  });

  it("Supabase non configuré : erreur explicite (nom de variable seulement)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", undefined);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", undefined);
    __resetEnvForTests();
    await expect(createSupabaseServerClient()).rejects.toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
  });
});
