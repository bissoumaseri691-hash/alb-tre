import { afterEach, describe, expect, it, vi } from "vitest";
import { createServerClient } from "@supabase/ssr";
import { __resetEnvForTests } from "@/lib/env";
import {
  buildAuthCookieOptions,
  getAuthCookieOptions,
  hardenAuthCookieOptions,
  shouldUseSecureCookies,
  type AuthCookieOptions,
} from "./cookie-options";

const DEV: AuthCookieOptions = { httpOnly: true, sameSite: "lax", secure: false };
const PROD: AuthCookieOptions = { httpOnly: true, sameSite: "lax", secure: true };

/** Valeurs par défaut de @supabase/ssr 0.12 (src/utils/constants.ts). */
const LIBRARY_DEFAULTS = { path: "/", sameSite: "lax", httpOnly: false, maxAge: 400 * 24 * 60 * 60 } as const;

describe("shouldUseSecureCookies / buildAuthCookieOptions", () => {
  it("production et staging : toujours Secure, même si APP_URL est mal renseignée", () => {
    for (const appEnv of ["production", "staging"] as const) {
      for (const appUrl of ["https://app.exemple.fr", "http://localhost:3000", ""]) {
        expect(shouldUseSecureCookies({ appEnv, appUrl }), `${appEnv} ${appUrl}`).toBe(true);
      }
    }
  });

  it("développement et test : Secure seulement si l'application est servie en HTTPS", () => {
    for (const appEnv of ["development", "test"] as const) {
      expect(shouldUseSecureCookies({ appEnv, appUrl: "http://localhost:3000" })).toBe(false);
      expect(shouldUseSecureCookies({ appEnv, appUrl: "http://192.168.1.10:3000" })).toBe(false);
      expect(shouldUseSecureCookies({ appEnv, appUrl: "https://tunnel.exemple.dev" })).toBe(true);
      expect(shouldUseSecureCookies({ appEnv, appUrl: " HTTPS://tunnel.exemple.dev" })).toBe(true);
      // « https » ailleurs que dans le protocole ne compte pas.
      expect(shouldUseSecureCookies({ appEnv, appUrl: "http://https.exemple.fr" })).toBe(false);
    }
  });

  it("HttpOnly et SameSite=Lax dans TOUS les environnements", () => {
    for (const appEnv of ["development", "test", "staging", "production"] as const) {
      for (const appUrl of ["http://localhost:3000", "https://app.exemple.fr"]) {
        const options = buildAuthCookieOptions({ appEnv, appUrl });
        expect(options.httpOnly).toBe(true);
        expect(options.sameSite).toBe("lax");
        expect(Object.keys(options).sort()).toEqual(["httpOnly", "sameSite", "secure"]);
      }
    }
    expect(buildAuthCookieOptions({ appEnv: "production", appUrl: "https://app.exemple.fr" })).toEqual(PROD);
    expect(buildAuthCookieOptions({ appEnv: "development", appUrl: "http://localhost:3000" })).toEqual(DEV);
  });
});

describe("getAuthCookieOptions (environnement courant)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    __resetEnvForTests();
  });

  it("lit APP_ENV et APP_URL via env.ts", () => {
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("APP_URL", "https://app.exemple.fr");
    __resetEnvForTests();
    expect(getAuthCookieOptions()).toEqual(PROD);

    vi.stubEnv("APP_ENV", "development");
    vi.stubEnv("APP_URL", "http://localhost:3000");
    __resetEnvForTests();
    expect(getAuthCookieOptions()).toEqual(DEV);

    vi.stubEnv("APP_ENV", "staging");
    __resetEnvForTests();
    expect(getAuthCookieOptions()).toEqual(PROD);
  });
});

describe("hardenAuthCookieOptions", () => {
  it("impose HttpOnly sur les options par défaut de la librairie (httpOnly: false), en gardant le reste", () => {
    expect(hardenAuthCookieOptions(LIBRARY_DEFAULTS, DEV)).toEqual({
      path: "/",
      sameSite: "lax",
      httpOnly: true,
      secure: false,
      maxAge: 34_560_000,
    });
    expect(hardenAuthCookieOptions(LIBRARY_DEFAULTS, PROD)).toMatchObject({ httpOnly: true, sameSite: "lax", secure: true });
  });

  it("une suppression (maxAge 0) garde sa durée, son chemin et son domaine", () => {
    expect(hardenAuthCookieOptions({ ...LIBRARY_DEFAULTS, maxAge: 0, domain: ".exemple.fr", path: "/app" }, PROD)).toEqual({
      path: "/app",
      domain: ".exemple.fr",
      sameSite: "lax",
      httpOnly: true,
      secure: true,
      maxAge: 0,
    });
  });

  it("réécrit toute valeur plus faible : httpOnly false, SameSite none ou strict, secure false en production", () => {
    for (const weak of [
      { httpOnly: false, sameSite: "none", secure: false },
      { httpOnly: false, sameSite: false },
      { sameSite: "strict", secure: false },
      { sameSite: true },
    ] as const) {
      expect(hardenAuthCookieOptions(weak, PROD), JSON.stringify(weak)).toMatchObject({
        httpOnly: true,
        sameSite: "lax",
        secure: true,
      });
    }
  });

  it("en développement local, Secure est retiré même si la librairie le demandait", () => {
    expect(hardenAuthCookieOptions({ secure: true }, DEV).secure).toBe(false);
  });

  it("options absentes : attributs imposés, chemin racine", () => {
    for (const none of [undefined, null, {}]) {
      expect(hardenAuthCookieOptions(none, PROD)).toEqual({ path: "/", httpOnly: true, sameSite: "lax", secure: true });
    }
  });

  it("ne modifie pas l'objet reçu", () => {
    const original = { ...LIBRARY_DEFAULTS };
    const hardened = hardenAuthCookieOptions(original, PROD);
    expect(original).toEqual(LIBRARY_DEFAULTS);
    expect(hardened).not.toBe(original);
  });
});

/**
 * Vérification sur la VRAIE librairie (@supabase/ssr installée), sans réseau : `fetch` est
 * remplacé par un faux serveur Auth. Garde-fou contre un changement de comportement lors
 * d'une mise à jour : tout cookie de session écrit par le client serveur doit être HttpOnly.
 */
describe("@supabase/ssr : cookies réellement écrits par le client serveur", () => {
  type Written = { name: string; value: string; options: Record<string, unknown> };

  const SESSION = {
    access_token: "jeton-acces-factice",
    refresh_token: "jeton-rafraichissement-factice",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: "0a7f3c1e-1111-4111-8111-111111111111", aud: "authenticated", role: "authenticated", email: "x@exemple.fr" },
  };

  function fakeAuthServer() {
    const requests: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      requests.push(new URL(url).pathname);
      const body = url.includes("/token") ? SESSION : {};
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    };
    return { fetchImpl, requests };
  }

  /** Même câblage que supabase-server.ts et proxy-session.ts. */
  function client(forced: AuthCookieOptions, opts: { passCookieOptions: boolean; harden: boolean }) {
    const jar = new Map<string, string>();
    const written: Written[] = [];
    const server = fakeAuthServer();
    const supabase = createServerClient("https://projet.supabase.co", "sb_publishable_test", {
      ...(opts.passCookieOptions ? { cookieOptions: forced } : {}),
      global: { fetch: server.fetchImpl },
      cookies: {
        getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
        setAll(cookiesToSet) {
          for (const { name, value, options } of cookiesToSet) {
            const finalOptions = opts.harden ? hardenAuthCookieOptions(options, forced) : options;
            written.push({ name, value, options: finalOptions as Record<string, unknown> });
            if (finalOptions.maxAge === 0) jar.delete(name);
            else jar.set(name, value);
          }
        },
      },
    });
    return { supabase, written, server };
  }

  it("constat : sans rien imposer, la librairie écrit des cookies lisibles en JavaScript (httpOnly: false)", async () => {
    const { supabase, written } = client(PROD, { passCookieOptions: false, harden: false });
    const { error } = await supabase.auth.signInWithPassword({ email: "x@exemple.fr", password: "mot-de-passe-factice" });
    expect(error).toBeNull();
    expect(written.length).toBeGreaterThan(0);
    expect(written.every((c) => c.options.httpOnly === false)).toBe(true);
  });

  it("`cookieOptions` seul suffit déjà : la librairie l'applique à chaque cookie de session", async () => {
    const { supabase, written } = client(PROD, { passCookieOptions: true, harden: false });
    await supabase.auth.signInWithPassword({ email: "x@exemple.fr", password: "mot-de-passe-factice" });
    expect(written.length).toBeGreaterThan(0);
    for (const cookie of written) {
      expect(cookie.options, cookie.name).toMatchObject({ httpOnly: true, sameSite: "lax", secure: true, path: "/" });
    }
  });

  it("le durcissement à l'écriture suffit aussi, sans `cookieOptions` (double sécurité)", async () => {
    const { supabase, written } = client(PROD, { passCookieOptions: false, harden: true });
    await supabase.auth.signInWithPassword({ email: "x@exemple.fr", password: "mot-de-passe-factice" });
    expect(written.length).toBeGreaterThan(0);
    for (const cookie of written) {
      expect(cookie.options, cookie.name).toMatchObject({ httpOnly: true, sameSite: "lax", secure: true });
    }
  });

  it("connexion, vérificateur PKCE (mot de passe oublié) et déconnexion : tous les cookies sont HttpOnly", async () => {
    const { supabase, written, server } = client(DEV, { passCookieOptions: true, harden: true });

    await supabase.auth.signInWithPassword({ email: "x@exemple.fr", password: "mot-de-passe-factice" });
    const sessionCookies = written.filter((c) => c.name.startsWith("sb-projet-auth-token") && c.value !== "");
    expect(sessionCookies.length).toBeGreaterThan(0);
    // Durée de vie conservée (400 jours) : seule la sécurité est réécrite.
    expect(sessionCookies[0].options).toMatchObject({ maxAge: 34_560_000, path: "/" });

    await supabase.auth.resetPasswordForEmail("x@exemple.fr", { redirectTo: "https://app.exemple.fr/auth/callback" });
    expect(written.some((c) => c.name.includes("code-verifier"))).toBe(true);

    await supabase.auth.signOut({ scope: "local" });
    const removals = written.filter((c) => c.options.maxAge === 0);
    expect(removals.length).toBeGreaterThan(0);

    for (const cookie of written) {
      expect(cookie.options, cookie.name).toMatchObject({ httpOnly: true, sameSite: "lax", secure: false });
    }
    // Aucun appel réseau réel : tout est passé par le faux serveur Auth.
    expect(server.requests.length).toBeGreaterThanOrEqual(2);
    expect(server.requests.every((path) => path.startsWith("/auth/v1/"))).toBe(true);
  });
});
