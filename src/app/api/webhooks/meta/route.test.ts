import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetEnvForTests } from "@/lib/env";

const mocks = vi.hoisted(() => ({
  send: vi.fn<(payload: unknown) => Promise<{ ids: string[] }>>(),
  captureError: vi.fn<(err: unknown, context?: Record<string, unknown>) => void>(),
}));

vi.mock("@/inngest/client", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/inngest/client")>();
  return { ...original, inngest: { send: mocks.send } };
});

vi.mock("@/lib/observability", () => ({ captureError: mocks.captureError }));

const { GET, POST, runtime, dynamic } = await import("./route");

const APP_SECRET = "app-secret-route-0123456789abcdef";
const VERIFY_TOKEN = "jeton-de-verification-webhook-123";
const URL_BASE = "https://albatre.example/api/webhooks/meta";

/** Notification réaliste : identifiants numériques, un lead de 17 chiffres, un champ non leadgen. */
const BODY = `{"object":"page","entry":[{"id":102938475610293,"time":1762675300,"changes":[{"field":"leadgen","value":{"ad_id":120211234567890123,"form_id":987654321098765,"leadgen_id":12345678901234567,"created_time":1762675290,"page_id":102938475610293,"adgroup_id":120211234567890124}},{"field":"feed","value":{"message":"Bonjour, je m'appelle Hélène, 06 12 34 56 78"}}]},{"id":"102938475610293","time":1762675400,"changes":[{"field":"leadgen","value":{"leadgen_id":"9876543210987654","page_id":"102938475610293","form_id":"987654321098765","created_time":1762675395}}]}]}`;

function sign(body: string, secret = APP_SECRET): string {
  return `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
}

function post(body: string, signature: string | null): Request {
  const headers = new Headers({ "content-type": "application/json" });
  if (signature !== null) headers.set("x-hub-signature-256", signature);
  return new Request(URL_BASE, { method: "POST", body, headers });
}

function allLogs(...spies: Array<{ mock: { calls: unknown[][] } }>): string {
  return JSON.stringify(spies.flatMap((s) => s.mock.calls));
}

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
let info: ReturnType<typeof vi.spyOn>;
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.stubEnv("META_APP_SECRET", APP_SECRET);
  vi.stubEnv("META_WEBHOOK_VERIFY_TOKEN", VERIFY_TOKEN);
  __resetEnvForTests();
  mocks.send.mockReset();
  mocks.send.mockResolvedValue({ ids: [] });
  mocks.captureError.mockReset();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
  info = vi.spyOn(console, "info").mockImplementation(() => {});
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  __resetEnvForTests();
  vi.restoreAllMocks();
});

describe("configuration de la route", () => {
  it("runtime Node.js et rendu dynamique", () => {
    expect(runtime).toBe("nodejs");
    expect(dynamic).toBe("force-dynamic");
  });
});

describe("GET /api/webhooks/meta (poignée de main)", () => {
  const verify = (params: Record<string, string>) => GET(new Request(`${URL_BASE}?${new URLSearchParams(params)}`));

  it("renvoie hub.challenge en texte brut (200) quand le jeton correspond", async () => {
    const res = await verify({ "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "1158201444" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(await res.text()).toBe("1158201444");
  });

  it("403 si le jeton est faux, absent, ou si hub.mode n'est pas subscribe", async () => {
    expect((await verify({ "hub.mode": "subscribe", "hub.verify_token": "faux", "hub.challenge": "1" })).status).toBe(403);
    expect((await verify({ "hub.mode": "subscribe", "hub.challenge": "1" })).status).toBe(403);
    expect((await verify({ "hub.mode": "unsubscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "1" })).status).toBe(
      403,
    );
    expect((await verify({})).status).toBe(403);
  });

  it("403 si le challenge n'a pas une forme attendue (aucun texte arbitraire renvoyé)", async () => {
    const res = await verify({
      "hub.mode": "subscribe",
      "hub.verify_token": VERIFY_TOKEN,
      "hub.challenge": "<script>alert(1)</script>",
    });
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain("<script>");
  });

  it("403 et erreur signalée si META_WEBHOOK_VERIFY_TOKEN n'est pas configuré", async () => {
    vi.stubEnv("META_WEBHOOK_VERIFY_TOKEN", "");
    __resetEnvForTests();
    const res = await verify({ "hub.mode": "subscribe", "hub.verify_token": "", "hub.challenge": "1" });
    expect(res.status).toBe(403);
    expect(mocks.captureError).toHaveBeenCalledOnce();
  });
});

describe("POST /api/webhooks/meta (notification)", () => {
  it("signature valide : un événement Inngest par lead, identifiant déterministe, 200", async () => {
    const res = await POST(post(BODY, sign(BODY)));
    expect(res.status).toBe(200);
    expect(mocks.send).toHaveBeenCalledOnce();
    const events = mocks.send.mock.calls[0][0] as Array<{ name: string; id: string; data: Record<string, unknown> }>;
    expect(events.map((e) => ({ name: e.name, id: e.id, data: e.data }))).toEqual([
      {
        name: "collecte/meta.leadgen",
        id: "meta-leadgen-12345678901234567",
        data: {
          leadgenId: "12345678901234567",
          pageId: "102938475610293",
          formId: "987654321098765",
          adId: "120211234567890123",
          adgroupId: "120211234567890124",
          createdTime: 1762675290,
        },
      },
      {
        name: "collecte/meta.leadgen",
        id: "meta-leadgen-9876543210987654",
        data: { leadgenId: "9876543210987654", pageId: "102938475610293", formId: "987654321098765", createdTime: 1762675395 },
      },
    ]);
  });

  it("les événements envoyés respectent le schéma de l'événement typé", async () => {
    await POST(post(BODY, sign(BODY)));
    const events = mocks.send.mock.calls[0][0] as Array<{ validate: () => Promise<void> }>;
    for (const e of events) await expect(e.validate()).resolves.toBeUndefined();
  });

  it("un rejeu de la même notification produit les mêmes identifiants (dédoublonnage Inngest)", async () => {
    await POST(post(BODY, sign(BODY)));
    await POST(post(BODY, sign(BODY)));
    const ids = mocks.send.mock.calls.map((c) => (c[0] as Array<{ id: string }>).map((e) => e.id));
    expect(ids[0]).toEqual(ids[1]);
  });

  it("signature invalide ou absente : 401, rien n'est envoyé, le corps n'est jamais journalisé", async () => {
    const invalid = await POST(post(BODY, sign(BODY, "mauvais-secret")));
    expect(invalid.status).toBe(401);
    const missing = await POST(post(BODY, null));
    expect(missing.status).toBe(401);
    const malformed = await POST(post(BODY, "sha256=abc"));
    expect(malformed.status).toBe(401);
    expect(mocks.send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    const logs = allLogs(warn, error, info, log, mocks.captureError);
    expect(logs).not.toContain("Hélène");
    expect(logs).not.toContain("12345678901234567");
    expect(logs).not.toContain("06 12 34 56 78");
  });

  it("notification signée sans création de lead : 200 sans envoi", async () => {
    const body = JSON.stringify({ object: "page", entry: [{ id: "1", time: 1, changes: [{ field: "feed", value: {} }] }] });
    const res = await POST(post(body, sign(body)));
    expect(res.status).toBe(200);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("notification signée mais illisible : 400, erreur signalée sans le corps", async () => {
    const body = '{"object":"page","entry":[{"changes":[{"field":"leadgen","value":{"email":"helene@example.fr"}}]}]}';
    const res = await POST(post(body, sign(body)));
    expect(res.status).toBe(400);
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.captureError).toHaveBeenCalledOnce();
    expect(allLogs(warn, error, info, log, mocks.captureError)).not.toContain("helene@example.fr");

    const notJson = "pas du json";
    expect((await POST(post(notJson, sign(notJson)))).status).toBe(400);
  });

  it("échec d'Inngest : 500 pour que Meta rejoue la notification", async () => {
    mocks.send.mockRejectedValueOnce(new Error("Inngest indisponible"));
    const res = await POST(post(BODY, sign(BODY)));
    expect(res.status).toBe(500);
    expect(mocks.captureError).toHaveBeenCalledOnce();
    expect(allLogs(warn, error, info, log, mocks.captureError)).not.toContain("Hélène");
  });

  it("App Secret non configuré : 500 (Meta rejouera une fois corrigé), rien n'est envoyé", async () => {
    vi.stubEnv("META_APP_SECRET", "");
    __resetEnvForTests();
    const res = await POST(post(BODY, sign(BODY, "")));
    expect(res.status).toBe(500);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("corps trop volumineux : 413", async () => {
    const big = `{"object":"page","entry":[],"x":"${"a".repeat(2_100_000)}"}`;
    const res = await POST(post(big, sign(big)));
    expect(res.status).toBe(413);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("gros lot (250 leads) : envois par paquets de 100", async () => {
    const changes = Array.from({ length: 250 }, (_, i) => ({
      field: "leadgen",
      value: { leadgen_id: String(100000000000000 + i), page_id: "1", created_time: 1762675290 },
    }));
    const body = JSON.stringify({ object: "page", entry: [{ id: "1", time: 1, changes }] });
    const res = await POST(post(body, sign(body)));
    expect(res.status).toBe(200);
    expect(mocks.send.mock.calls.map((c) => (c[0] as unknown[]).length)).toEqual([100, 100, 50]);
  });
});
