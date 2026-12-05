import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { __resetEnvForTests } from "@/lib/env";
import type { AuthCookieOptions } from "./cookie-options";
import { updateSession, type ProxyClientFactory, type ProxyCookieMethods } from "./proxy-session";

const CONFIG = { url: "https://projet.supabase.co", publishableKey: "sb_publishable_test" };
const BASE = "https://app.exemple.fr";

type Behaviour = {
  claims?: unknown;
  throws?: boolean;
  /** Simule un rafraîchissement de jeton : écrit des cookies pendant getClaims(). */
  refresh?: boolean;
  /** Options du cookie écrit pendant le rafraîchissement (par défaut : celles de @supabase/ssr). */
  refreshOptions?: Record<string, unknown>;
};

type SpyFactory = ProxyClientFactory & {
  cookieMethods?: ProxyCookieMethods;
  cookieOptions?: AuthCookieOptions;
  created: number;
};

function factory(b: Behaviour): SpyFactory {
  const create: ProxyClientFactory = (_config, cookies, cookieOptions) => {
    f.created += 1;
    f.cookieMethods = cookies;
    f.cookieOptions = cookieOptions;
    return {
      auth: {
        async getClaims() {
          if (b.throws) throw new Error("réseau indisponible");
          if (b.refresh) {
            cookies.setAll(
              [
                {
                  name: "sb-projet-auth-token",
                  value: "nouveau-jeton",
                  // Valeurs par défaut de @supabase/ssr 0.12 : lisible en JavaScript (httpOnly: false).
                  options: b.refreshOptions ?? { path: "/", sameSite: "lax", httpOnly: false, maxAge: 34_560_000 },
                },
              ],
              { "Cache-Control": "private, no-cache, no-store, must-revalidate, max-age=0", Expires: "0", Pragma: "no-cache" },
            );
          }
          return b.claims ? { data: { claims: b.claims }, error: null } : { data: null, error: null };
        },
      },
    };
  };
  const f: SpyFactory = Object.assign(create, { created: 0 });
  return f;
}

// Les tests ci-dessous passent par le chemin par défaut (lecture de l'environnement) : on
// s'assure seulement qu'aucune connexion de test n'est configurée sur la machine.
beforeEach(() => {
  vi.stubEnv("E2E_AUTH_USER_ID", undefined);
  __resetEnvForTests();
});

afterEach(() => {
  vi.unstubAllEnvs();
  __resetEnvForTests();
});

const isNext = (res: Response) => res.headers.get("x-middleware-next") === "1";

function req(path: string, init?: { method?: string; cookie?: string }) {
  return new NextRequest(new URL(path, BASE), {
    method: init?.method ?? "GET",
    headers: init?.cookie ? { cookie: init.cookie } : undefined,
  });
}

describe("updateSession (proxy)", () => {
  it("page protégée sans session : redirection vers /connexion avec le chemin d'origine", async () => {
    const res = await updateSession(req("/leads/42?onglet=notes"), { config: CONFIG, createClient: factory({}) });
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.origin).toBe(BASE);
    expect(location.pathname).toBe("/connexion");
    expect(location.searchParams.get("suivant")).toBe("/leads/42?onglet=notes");
  });

  it("racine sans session : /connexion sans paramètre superflu", async () => {
    const res = await updateSession(req("/pipeline"), { config: CONFIG, createClient: factory({}) });
    expect(res.headers.get("location")).toBe(`${BASE}/connexion`);
  });

  it("soumission POST sans session : 303", async () => {
    const res = await updateSession(req("/reglages", { method: "POST" }), { config: CONFIG, createClient: factory({}) });
    expect(res.status).toBe(303);
  });

  it("API protégée sans session : 401 JSON (pas de redirection)", async () => {
    const res = await updateSession(req("/api/leads"), { config: CONFIG, createClient: factory({}) });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "non_authentifie" });
  });

  it("page publique sans session : la requête continue", async () => {
    for (const path of ["/connexion", "/demande", "/completer/abc", "/mfa/verifier", "/auth/callback?code=x"]) {
      const res = await updateSession(req(path), { config: CONFIG, createClient: factory({}) });
      expect(isNext(res), path).toBe(true);
    }
  });

  it("session valide : la requête continue", async () => {
    const res = await updateSession(req("/pipeline", { cookie: "sb-projet-auth-token=ancien" }), {
      config: CONFIG,
      createClient: factory({ claims: { sub: "u1", aal: "aal1" } }),
    });
    expect(isNext(res)).toBe(true);
  });

  it("jeton rafraîchi : cookies et en-têtes anti-cache posés sur la réponse", async () => {
    const res = await updateSession(req("/pipeline", { cookie: "sb-projet-auth-token=ancien" }), {
      config: CONFIG,
      createClient: factory({ claims: { sub: "u1" }, refresh: true }),
    });
    expect(isNext(res)).toBe(true);
    expect(res.cookies.get("sb-projet-auth-token")?.value).toBe("nouveau-jeton");
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("cookies écrits pendant getClaims (ex. session effacée) recopiés sur la redirection", async () => {
    const res = await updateSession(req("/reglages", { cookie: "sb-projet-auth-token=invalide" }), {
      config: CONFIG,
      createClient: factory({ refresh: true }),
    });
    expect(res.status).toBe(307);
    expect(res.cookies.get("sb-projet-auth-token")?.value).toBe("nouveau-jeton");
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("le client lit les cookies de la requête", async () => {
    const f = factory({});
    await updateSession(req("/pipeline", { cookie: "sb-projet-auth-token=abc; autre=1" }), { config: CONFIG, createClient: f });
    expect(f.cookieMethods?.getAll()).toEqual([
      { name: "sb-projet-auth-token", value: "abc" },
      { name: "autre", value: "1" },
    ]);
  });

  it("erreur de vérification (réseau) : traité comme sans session", async () => {
    const res = await updateSession(req("/pipeline"), { config: CONFIG, createClient: factory({ throws: true }) });
    expect(res.status).toBe(307);
  });

  it("Supabase non configuré : échec « fermé » pour les pages protégées, public accessible", async () => {
    const closed = await updateSession(req("/pipeline"), { config: null });
    expect(closed.status).toBe(307);
    const open = await updateSession(req("/demande"), { config: null });
    expect(isNext(open)).toBe(true);
  });
});

describe("updateSession — cookies de session durcis", () => {
  const SESSION = "sb-projet-auth-token=ancien";

  it("cookie rafraîchi : HttpOnly et SameSite=Lax imposés, même si la librairie écrit httpOnly: false", async () => {
    const res = await updateSession(req("/pipeline", { cookie: SESSION }), {
      config: CONFIG,
      createClient: factory({ claims: { sub: "u1" }, refresh: true }),
      cookieOptions: { httpOnly: true, sameSite: "lax", secure: false },
    });
    expect(res.cookies.get("sb-projet-auth-token")).toMatchObject({
      value: "nouveau-jeton",
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/",
      maxAge: 34_560_000,
    });
    const header = res.headers.get("set-cookie") ?? "";
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/SameSite=lax/i);
    expect(header).not.toMatch(/Secure/i);
  });

  it("production : Secure en plus", async () => {
    const res = await updateSession(req("/pipeline", { cookie: SESSION }), {
      config: CONFIG,
      createClient: factory({ claims: { sub: "u1" }, refresh: true }),
      cookieOptions: { httpOnly: true, sameSite: "lax", secure: true },
    });
    expect(res.cookies.get("sb-projet-auth-token")).toMatchObject({ httpOnly: true, sameSite: "lax", secure: true });
    expect(res.headers.get("set-cookie")).toMatch(/Secure/i);
  });

  it("options hostiles ou incomplètes de la librairie : réécrites", async () => {
    for (const refreshOptions of [
      { httpOnly: false, sameSite: "none", secure: false },
      { sameSite: "strict" },
      {},
    ]) {
      const res = await updateSession(req("/pipeline", { cookie: SESSION }), {
        config: CONFIG,
        createClient: factory({ claims: { sub: "u1" }, refresh: true, refreshOptions }),
        cookieOptions: { httpOnly: true, sameSite: "lax", secure: true },
      });
      expect(res.cookies.get("sb-projet-auth-token"), JSON.stringify(refreshOptions)).toMatchObject({
        httpOnly: true,
        sameSite: "lax",
        secure: true,
        path: "/",
      });
    }
  });

  it("suppression de session (maxAge 0) : durcie elle aussi, et recopiée sur la redirection", async () => {
    const res = await updateSession(req("/reglages", { cookie: SESSION }), {
      config: CONFIG,
      createClient: factory({ refresh: true, refreshOptions: { path: "/", httpOnly: false, maxAge: 0 } }),
      cookieOptions: { httpOnly: true, sameSite: "lax", secure: true },
    });
    expect(res.status).toBe(307);
    expect(res.cookies.get("sb-projet-auth-token")).toMatchObject({ httpOnly: true, sameSite: "lax", secure: true, maxAge: 0 });
  });

  it("les attributs imposés sont aussi transmis à la librairie (cookieOptions)", async () => {
    const f = factory({});
    await updateSession(req("/pipeline"), {
      config: CONFIG,
      createClient: f,
      cookieOptions: { httpOnly: true, sameSite: "lax", secure: true },
    });
    expect(f.cookieOptions).toEqual({ httpOnly: true, sameSite: "lax", secure: true });
  });

  it("par défaut, les attributs viennent de l'environnement : Secure en production et en staging", async () => {
    for (const [appEnv, secure] of [
      ["production", true],
      ["staging", true],
      ["development", false],
      ["test", false],
    ] as const) {
      vi.stubEnv("APP_ENV", appEnv);
      vi.stubEnv("APP_URL", "http://localhost:3000");
      __resetEnvForTests();
      const f = factory({ claims: { sub: "u1" }, refresh: true });
      const res = await updateSession(req("/pipeline", { cookie: SESSION }), { config: CONFIG, createClient: f });
      expect(f.cookieOptions, appEnv).toEqual({ httpOnly: true, sameSite: "lax", secure });
      expect(res.cookies.get("sb-projet-auth-token"), appEnv).toMatchObject({ httpOnly: true, sameSite: "lax", secure });
    }
  });
});

describe("updateSession — connexion de test (e2e)", () => {
  const E2E_USER = "0a7f3c1e-1111-4111-8111-111111111111";

  it("crochet actif : les pages protégées et l'API passent sans session, sans créer de client Supabase", async () => {
    for (const path of ["/pipeline", "/leads/42?onglet=notes", "/reglages", "/api/leads", "/connexion", "/demande"]) {
      const f = factory({});
      const res = await updateSession(req(path), { config: CONFIG, createClient: f, e2eUserId: E2E_USER });
      expect(isNext(res), path).toBe(true);
      expect(f.created, path).toBe(0);
      expect(res.headers.get("set-cookie"), path).toBeNull();
    }
  });

  it("crochet actif sans Supabase configuré : la requête passe quand même", async () => {
    const res = await updateSession(req("/pipeline"), { config: null, e2eUserId: E2E_USER });
    expect(isNext(res)).toBe(true);
  });

  it("crochet actif : /deconnexion renvoie simplement vers /connexion (GET comme POST)", async () => {
    for (const [method, path] of [
      ["POST", "/deconnexion"],
      ["GET", "/deconnexion"],
      ["POST", "/deconnexion/"],
    ] as const) {
      const f = factory({});
      const res = await updateSession(req(path, { method }), { config: CONFIG, createClient: f, e2eUserId: E2E_USER });
      expect(res.status, `${method} ${path}`).toBe(303);
      expect(res.headers.get("location")).toBe(`${BASE}/connexion`);
      expect(res.headers.get("cache-control")).toContain("no-store");
      expect(f.created).toBe(0);
    }
  });

  it("crochet inactif (null) : comportement habituel, y compris pour /deconnexion", async () => {
    const closed = await updateSession(req("/pipeline"), { config: CONFIG, createClient: factory({}), e2eUserId: null });
    expect(closed.status).toBe(307);
    expect(new URL(closed.headers.get("location") ?? "").pathname).toBe("/connexion");
    const api = await updateSession(req("/api/leads"), { config: CONFIG, createClient: factory({}), e2eUserId: null });
    expect(api.status).toBe(401);
    // /deconnexion est public : la route s'exécute (fermeture de la session Supabase).
    const f = factory({});
    const logout = await updateSession(req("/deconnexion", { method: "POST" }), {
      config: CONFIG,
      createClient: f,
      e2eUserId: null,
    });
    expect(isNext(logout)).toBe(true);
    expect(f.created).toBe(1);
  });

  describe("par défaut, la garde lit l'environnement", () => {
    function setEnv(vars: { NODE_ENV: string; APP_ENV: string; E2E_AUTH_USER_ID?: string }) {
      vi.stubEnv("NODE_ENV", vars.NODE_ENV);
      vi.stubEnv("APP_ENV", vars.APP_ENV);
      vi.stubEnv("E2E_AUTH_USER_ID", vars.E2E_AUTH_USER_ID);
      __resetEnvForTests();
    }

    it("hors production + APP_ENV=test + identifiant : la requête passe", async () => {
      setEnv({ NODE_ENV: "development", APP_ENV: "test", E2E_AUTH_USER_ID: E2E_USER });
      const f = factory({});
      const res = await updateSession(req("/pipeline"), { config: CONFIG, createClient: f });
      expect(isNext(res)).toBe(true);
      expect(f.created).toBe(0);
    });

    it("build de production, staging, développement ordinaire ou identifiant absent : session exigée", async () => {
      for (const vars of [
        { NODE_ENV: "production", APP_ENV: "test", E2E_AUTH_USER_ID: E2E_USER },
        { NODE_ENV: "production", APP_ENV: "production", E2E_AUTH_USER_ID: E2E_USER },
        { NODE_ENV: "development", APP_ENV: "staging", E2E_AUTH_USER_ID: E2E_USER },
        { NODE_ENV: "development", APP_ENV: "production", E2E_AUTH_USER_ID: E2E_USER },
        { NODE_ENV: "development", APP_ENV: "development", E2E_AUTH_USER_ID: E2E_USER },
        { NODE_ENV: "development", APP_ENV: "test" },
      ]) {
        setEnv(vars);
        const f = factory({});
        const res = await updateSession(req("/pipeline"), { config: CONFIG, createClient: f });
        expect(res.status, JSON.stringify(vars)).toBe(307);
        expect(f.created, JSON.stringify(vars)).toBe(1);
      }
    });
  });
});

/**
 * Proxy avec la VRAIE librairie @supabase/ssr (client par défaut), sans réseau : `fetch` est
 * remplacé par un faux serveur Auth. Une session expirée est rafraîchie pendant getClaims() ;
 * les cookies du nouveau jeton posés sur la réponse doivent être HttpOnly.
 */
describe("updateSession — vraie librairie @supabase/ssr (jeton rafraîchi)", () => {
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = () => Math.floor(Date.now() / 1000);
  const USER = { id: "0a7f3c1e-1111-4111-8111-111111111111", aud: "authenticated", role: "authenticated", email: "x@exemple.fr" };

  /** Jeton d'accès au format JWT (HS256 : la librairie le fait vérifier par le serveur Auth). */
  function accessToken(exp: number): string {
    const signature = Buffer.from("signature-factice").toString("base64url");
    return `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, role: "authenticated", aal: "aal1", exp })}.${signature}`;
  }

  function sessionCookie(expiresAt: number): string {
    const session = {
      access_token: accessToken(expiresAt),
      refresh_token: "ancien-jeton-de-rafraichissement",
      token_type: "bearer",
      expires_in: 3600,
      expires_at: expiresAt,
      user: USER,
    };
    return `sb-projet-auth-token=base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
  }

  const requests: string[] = [];

  beforeEach(() => {
    requests.length = 0;
    vi.stubGlobal("fetch", async (input: string | URL | Request) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      requests.push(`${url.pathname}${url.search}`);
      const fresh = {
        access_token: accessToken(now() + 3600),
        refresh_token: "nouveau-jeton-de-rafraichissement",
        token_type: "bearer",
        expires_in: 3600,
        expires_at: now() + 3600,
        user: USER,
      };
      const body = url.pathname.endsWith("/token") ? fresh : USER;
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("session expirée : rafraîchie, la requête continue et les nouveaux cookies sont HttpOnly + Secure", async () => {
    const res = await updateSession(req("/pipeline", { cookie: sessionCookie(now() - 60) }), {
      config: CONFIG,
      cookieOptions: { httpOnly: true, sameSite: "lax", secure: true },
      e2eUserId: null,
    });
    expect(requests[0]).toBe("/auth/v1/token?grant_type=refresh_token");
    expect(isNext(res)).toBe(true);

    const written = res.cookies.getAll().filter((c) => c.name.startsWith("sb-projet-auth-token"));
    expect(written.length).toBeGreaterThan(0);
    for (const cookie of written) {
      expect(cookie, cookie.name).toMatchObject({ httpOnly: true, sameSite: "lax", secure: true, path: "/" });
    }
    expect(written.some((c) => c.value.startsWith("base64-"))).toBe(true);
    // En-têtes anti-cache fournis par la librairie avec les cookies.
    expect(res.headers.get("cache-control")).toContain("no-store");
    for (const line of res.headers.getSetCookie()) {
      expect(line).toMatch(/HttpOnly/i);
      expect(line).toMatch(/Secure/i);
      expect(line).toMatch(/SameSite=lax/i);
    }
  });

  it("développement local : mêmes cookies, HttpOnly sans Secure", async () => {
    const res = await updateSession(req("/pipeline", { cookie: sessionCookie(now() - 60) }), {
      config: CONFIG,
      cookieOptions: { httpOnly: true, sameSite: "lax", secure: false },
      e2eUserId: null,
    });
    const written = res.cookies.getAll().filter((c) => c.name.startsWith("sb-projet-auth-token"));
    expect(written.length).toBeGreaterThan(0);
    for (const cookie of written) expect(cookie).toMatchObject({ httpOnly: true, sameSite: "lax", secure: false });
  });

  it("session encore valide : aucun cookie réécrit, la requête continue", async () => {
    const res = await updateSession(req("/pipeline", { cookie: sessionCookie(now() + 3000) }), {
      config: CONFIG,
      cookieOptions: { httpOnly: true, sameSite: "lax", secure: true },
      e2eUserId: null,
    });
    expect(isNext(res)).toBe(true);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(requests.some((r) => r.startsWith("/auth/v1/token"))).toBe(false);
  });

  it("sans cookie de session : aucun appel au serveur Auth, redirection vers /connexion", async () => {
    const res = await updateSession(req("/pipeline"), {
      config: CONFIG,
      cookieOptions: { httpOnly: true, sameSite: "lax", secure: true },
      e2eUserId: null,
    });
    expect(res.status).toBe(307);
    expect(requests).toEqual([]);
  });
});
