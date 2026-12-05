import { describe, expect, it, vi, afterEach } from "vitest";
import type { Breadcrumb, ErrorEvent, Log } from "@sentry/nextjs";
import { buildSentryOptions } from "./sentry-options";
import { publicAppEnv, publicSentryDsn } from "./public-env";
import { REDACTED } from "./scrub";

const DSN = "https://cle@o123.ingest.de.sentry.io/456";

describe("buildSentryOptions", () => {
  it("coupe toute collecte de données personnelles", () => {
    const o = buildSentryOptions({ dsn: DSN, environment: "staging", runtime: "nodejs" });
    expect(o.dsn).toBe(DSN);
    expect(o.enabled).toBe(true);
    expect(o.environment).toBe("staging");
    expect(o.initialScope.tags).toEqual({ runtime: "nodejs" });
    expect(o.dataCollection).toMatchObject({
      userInfo: false,
      cookies: false,
      httpBodies: [],
      urlQueryParams: false,
      genAI: { inputs: false, outputs: false },
      databaseQueryData: false,
      stackFrameVariables: false,
    });
    expect(o.dataCollection.httpHeaders.response).toBe(false);
    expect(o.dataCollection.httpHeaders.request.allow).not.toContain("cookie");
    expect(o.dataCollection.httpHeaders.request.allow).not.toContain("x-forwarded-for");
    // Pas de traçage ni de Session Replay.
    expect(o).not.toHaveProperty("tracesSampleRate");
    expect(o).not.toHaveProperty("replaysSessionSampleRate");
    expect(o).not.toHaveProperty("integrations");
  });

  it("normalise le nom d'environnement", () => {
    expect(buildSentryOptions({ dsn: DSN, environment: " pré prod/2 ", runtime: "edge" }).environment).toBe("pré-prod-2");
    expect(buildSentryOptions({ dsn: DSN, environment: "", runtime: "edge" }).environment).toBe("inconnu");
  });

  it("désactive l'envoi si le DSN est vide", () => {
    expect(buildSentryOptions({ dsn: "", environment: "test", runtime: "browser" }).enabled).toBe(false);
  });

  it("branche le masquage sur beforeSend, beforeBreadcrumb et beforeSendLog", () => {
    const o = buildSentryOptions({ dsn: DSN, environment: "test", runtime: "browser" });
    const event = { type: undefined, message: "lead a@b.fr", user: { email: "a@b.fr", id: "u1" } } as ErrorEvent;
    expect(o.beforeSend(event)).toMatchObject({ message: `lead ${REDACTED.email}`, user: { id: "u1" } });

    const crumb: Breadcrumb = { category: "console", message: "tel 0612345678" };
    expect(o.beforeBreadcrumb(crumb)?.message).toBe(`tel ${REDACTED.phone}`);

    const log = { level: "error", message: "contact a@b.fr", attributes: { email: "a@b.fr" } } as Log;
    expect(o.beforeSendLog(log)).toMatchObject({ message: `contact ${REDACTED.email}`, attributes: { email: REDACTED.filtered } });
  });
});

describe("variables publiques du navigateur", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("DSN absent ou invalide -> Sentry désactivé", () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    expect(publicSentryDsn()).toBeUndefined();
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "pas-une-url");
    expect(publicSentryDsn()).toBeUndefined();
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    expect(publicSentryDsn()).toBe(DSN);
  });

  it("environnement : NEXT_PUBLIC_APP_ENV, sinon déduit de NODE_ENV", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_ENV", "staging");
    expect(publicAppEnv()).toBe("staging");
    vi.stubEnv("NEXT_PUBLIC_APP_ENV", "inconnu");
    vi.stubEnv("NODE_ENV", "production");
    expect(publicAppEnv()).toBe("production");
    vi.stubEnv("NODE_ENV", "development");
    expect(publicAppEnv()).toBe("development");
  });
});
