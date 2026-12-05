import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createTestDb, type TestDb } from "@/db/testing";
import { optOuts } from "@/db/schema";
import type { Db } from "@/db/types";
import { isOptedOut } from "@/lib/messaging/opt-out";
import { createSignedToken } from "@/lib/messaging/tokens";
import { createUnsubscribeToken } from "@/lib/messaging/unsubscribe";
import { resetEnvCache, testEnvValues } from "@/lib/messaging/test-fixtures";

const state = vi.hoisted(() => ({ db: null as Db | null, failDb: false, captured: [] as unknown[] }));

vi.mock("@/db", () => ({
  getDb: () => {
    if (state.failDb) throw new Error("base indisponible");
    if (!state.db) throw new Error("base de test non initialisée");
    return state.db;
  },
}));
vi.mock("@/lib/observability", () => ({
  captureError: (err: unknown) => {
    state.captured.push(err);
  },
}));

const { confirmUnsubscribe } = await import("./actions");
const { GET, POST } = await import("./un-clic/route");
const { INITIAL_UNSUBSCRIBE_STATE, UNSUBSCRIBE_MESSAGES } = await import("./state");

let t: TestDb;

beforeAll(async () => {
  for (const [k, v] of Object.entries(testEnvValues())) vi.stubEnv(k, v);
  resetEnvCache();
  t = await createTestDb();
  state.db = t.db;
});

afterAll(async () => {
  await t.close();
  vi.unstubAllEnvs();
  resetEnvCache();
});

beforeEach(async () => {
  await t.db.delete(optOuts);
  state.failDb = false;
  state.captured = [];
});

function form(token: string | null): FormData {
  const fd = new FormData();
  if (token !== null) fd.set("t", token);
  return fd;
}

describe("action serveur de désinscription", () => {
  it("enregistre l'opposition pour l'email du jeton et confirme (valeur masquée)", async () => {
    const token = createUnsubscribeToken({ kind: "email", value: "marie@exemple.fr" });
    const res = await confirmUnsubscribe(INITIAL_UNSUBSCRIBE_STATE, form(token));
    expect(res).toEqual({ status: "ok", kind: "email", masked: "m***@exemple.fr" });
    expect(await isOptedOut(t.db, { email: "marie@exemple.fr" })).toBe(true);
    const [row] = await t.db.select().from(optOuts);
    expect(row.source).toBe("lien_desinscription");
  });

  it("fonctionne aussi pour un téléphone", async () => {
    const token = createUnsubscribeToken({ kind: "phone", value: "06 12 34 56 78" });
    const res = await confirmUnsubscribe(INITIAL_UNSUBSCRIBE_STATE, form(token));
    expect(res).toMatchObject({ status: "ok", kind: "phone" });
    expect(await isOptedOut(t.db, { phone: "+33612345678" })).toBe(true);
  });

  it("jeton absent, altéré ou d'un autre usage : message poli, rien n'est écrit", async () => {
    const other = createSignedToken({ p: "complement", k: "email", v: "marie@exemple.fr" }, 3600);
    const valid = createUnsubscribeToken({ kind: "email", value: "marie@exemple.fr" });
    for (const fd of [form(null), form(""), form(`${valid}x`), form(other), form("x".repeat(5000))]) {
      expect(await confirmUnsubscribe(INITIAL_UNSUBSCRIBE_STATE, fd)).toEqual({
        status: "erreur",
        message: UNSUBSCRIBE_MESSAGES.invalidLink,
      });
    }
    expect(await t.db.select().from(optOuts)).toHaveLength(0);
  });

  it("erreur technique : signalée, message neutre", async () => {
    state.failDb = true;
    const token = createUnsubscribeToken({ kind: "email", value: "marie@exemple.fr" });
    expect(await confirmUnsubscribe(INITIAL_UNSUBSCRIBE_STATE, form(token))).toEqual({
      status: "erreur",
      message: UNSUBSCRIBE_MESSAGES.technical,
    });
    expect(state.captured).toHaveLength(1);
  });
});

describe("désinscription en un clic (RFC 8058)", () => {
  const url = (token: string) => `https://app.exemple.fr/desinscription/un-clic?t=${encodeURIComponent(token)}`;

  it("POST avec un jeton valide : opposition enregistrée", async () => {
    const token = createUnsubscribeToken({ kind: "email", value: "marie@exemple.fr" });
    const res = await POST(
      new NextRequest(url(token), {
        method: "POST",
        body: "List-Unsubscribe=One-Click",
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }),
    );
    expect(res.status).toBe(200);
    expect(await isOptedOut(t.db, { email: "marie@exemple.fr" })).toBe(true);
    const [row] = await t.db.select().from(optOuts);
    expect(row.source).toBe("lien_desinscription_un_clic");
  });

  it("POST avec un jeton invalide : 400, rien n'est écrit", async () => {
    const res = await POST(new NextRequest(url("abc.def.ghi"), { method: "POST" }));
    expect(res.status).toBe(400);
    expect(await t.db.select().from(optOuts)).toHaveLength(0);
  });

  it("GET ne désinscrit pas : redirection vers la page de confirmation", async () => {
    const token = createUnsubscribeToken({ kind: "email", value: "marie@exemple.fr" });
    const res = GET(new NextRequest(url(token)));
    expect(res.status).toBe(303);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.origin).toBe("https://app.exemple.fr");
    expect(location.pathname).toBe("/desinscription");
    expect(location.searchParams.get("t")).toBe(token);
    expect(await t.db.select().from(optOuts)).toHaveLength(0);
  });
});
