/**
 * Phase 4d — écriture chez Meta : requêtes conformes (POST, jeton dans le corps, jamais dans
 * l'adresse), création toujours EN PAUSE, vérification sans création (`validate_only`),
 * spécification recopiée en liste blanche, budgets en centimes, erreurs classées sans le jeton.
 */
import { describe, expect, it } from "vitest";
import { MetaWriteRejectedError, budgetCents, copyableSpec, createMetaAdsWriter, parseAdBudget, withVariantText } from "./ads-write";
import { MetaGraphError, MetaPermissionError } from "./graph";

const TOKEN = "jeton-systeme-tres-secret";

function fakeFetch(responses: Array<{ status?: number; body: unknown }>) {
  const calls: Array<{ url: URL; method: string; body: URLSearchParams | null }> = [];
  const impl = (async (input: URL | string, init?: RequestInit) => {
    calls.push({ url: new URL(String(input)), method: init?.method ?? "GET", body: typeof init?.body === "string" ? new URLSearchParams(init.body) : null });
    const next = responses.shift();
    if (!next) throw new Error("aucune réponse prévue");
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
  }) as typeof fetch;
  return { impl, calls };
}

function writer(responses: Array<{ status?: number; body: unknown }>) {
  const f = fakeFetch(responses);
  return { w: createMetaAdsWriter({ fetch: f.impl, accessToken: TOKEN, appSecret: null, version: "v27.0" }), calls: f.calls };
}

const SOURCE = {
  adset_id: "2380001",
  creative: {
    id: "777",
    object_story_spec: {
      page_id: "1050001",
      instagram_user_id: "1780001",
      link_data: {
        link: "https://fb.me/",
        message: "Vos vitres comme neuves à Melun.",
        name: "Vitres impeccables",
        description: "Devis gratuit",
        image_hash: "abc123",
        picture: "https://scontent.exemple/img.jpg",
        image_crops: { "191x100": [[0, 0], [100, 52]] },
        call_to_action: { type: "SIGN_UP", value: { lead_gen_form_id: "4440001", link: "https://fb.me/" } },
      },
    },
  },
};

describe("spécification recopiée", () => {
  it("liste blanche : image_hash gardé (jamais avec picture), champs inconnus retirés, formulaire gardé", () => {
    const copy = copyableSpec(SOURCE);
    expect(copy.unsupported).toBeNull();
    expect(copy.adsetId).toBe("2380001");
    expect(copy.spec).toEqual({
      page_id: "1050001",
      instagram_user_id: "1780001",
      link_data: {
        link: "https://fb.me/",
        message: "Vos vitres comme neuves à Melun.",
        name: "Vitres impeccables",
        description: "Devis gratuit",
        image_hash: "abc123",
        call_to_action: { type: "SIGN_UP", value: { lead_gen_form_id: "4440001", link: "https://fb.me/" } },
      },
    });
  });

  it("vidéo, carrousel, création dynamique, publication existante, sans page : à faire à la main", () => {
    const base = SOURCE.creative.object_story_spec;
    const cases: unknown[] = [
      { adset_id: "1", creative: { object_story_spec: { page_id: "2", video_data: { video_id: "3" } } } },
      { adset_id: "1", creative: { object_story_spec: { ...base, link_data: { ...base.link_data, child_attachments: [{}, {}] } } } },
      { adset_id: "1", creative: { asset_feed_spec: { bodies: [] }, object_story_spec: base } },
      { adset_id: "1", creative: { object_story_id: "2_3" } },
      { adset_id: "1", creative: { object_story_spec: { link_data: base.link_data } } },
      { creative: { object_story_spec: base } },
    ];
    for (const c of cases) {
      const copy = copyableSpec(c);
      expect(copy.spec).toBeNull();
      expect(copy.unsupported).toMatch(/à la main/);
    }
  });

  it("textes de la variante : message, titre, description (retirée si vide) ; le reste inchangé", () => {
    const spec = copyableSpec(SOURCE).spec!;
    const v = withVariantText(spec, { titre: "Plus de lumière", texte: "Une équipe soigneuse pour vos vitres.", description: null });
    expect(v.link_data).toMatchObject({ message: "Une équipe soigneuse pour vos vitres.", name: "Plus de lumière", image_hash: "abc123", link: "https://fb.me/" });
    expect(v.link_data).not.toHaveProperty("description");
    expect(v.link_data.call_to_action?.value?.lead_gen_form_id).toBe("4440001");
    expect(spec.link_data.message).toBe("Vos vitres comme neuves à Melun.");
  });
});

describe("budgets", () => {
  it("centimes entiers, ensemble de pubs d'abord, sinon campagne", () => {
    expect(budgetCents("3000")).toBe(3000);
    expect(budgetCents("0")).toBeNull();
    expect(budgetCents("12.5")).toBeNull();
    expect(budgetCents(undefined)).toBeNull();
    expect(parseAdBudget({ adset: { daily_budget: "2500" }, campaign: { daily_budget: "9000" } })).toEqual({ dailyCents: 2500, lifetimeCents: null, level: "ensemble" });
    expect(parseAdBudget({ adset: { daily_budget: "0" }, campaign: { daily_budget: "9000" } })).toEqual({ dailyCents: 9000, lifetimeCents: null, level: "campagne" });
    expect(parseAdBudget({ adset: { lifetime_budget: "50000" } })).toEqual({ dailyCents: null, lifetimeCents: 50000, level: "ensemble" });
    expect(parseAdBudget({})).toEqual({ dailyCents: null, lifetimeCents: null, level: null });
  });
});

describe("requêtes", () => {
  it("mise en pause : POST /{ad_id}, statut et jeton dans le corps, rien dans l'adresse", async () => {
    const { w, calls } = writer([{ body: { success: true } }]);
    await w.setAdStatus("120003", "PAUSED");
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url.toString()).toBe("https://graph.facebook.com/v27.0/120003");
    expect(calls[0].body?.get("status")).toBe("PAUSED");
    expect(calls[0].body?.get("access_token")).toBe(TOKEN);
  });

  it("création : toujours EN PAUSE, spécification dans `creative`, identifiant renvoyé", async () => {
    const { w, calls } = writer([{ body: { id: "120099", success: true } }]);
    const spec = copyableSpec(SOURCE).spec!;
    const out = await w.createPausedAd("123", { name: "Albâtre · variante 1", adsetId: "2380001", spec }, { validateOnly: false });
    expect(out).toEqual({ id: "120099" });
    const body = calls[0].body!;
    expect(calls[0].url.pathname).toBe("/v27.0/act_123/ads");
    expect(body.get("status")).toBe("PAUSED");
    expect(body.get("adset_id")).toBe("2380001");
    expect(body.get("execution_options")).toBeNull();
    expect(JSON.parse(body.get("creative")!)).toEqual({ name: "Albâtre · variante 1", object_story_spec: spec });
  });

  it("vérification seule : `validate_only`, aucun identifiant", async () => {
    const { w, calls } = writer([{ body: { success: true } }]);
    const out = await w.createPausedAd("123", { name: "x", adsetId: "2380001", spec: copyableSpec(SOURCE).spec! }, { validateOnly: true });
    expect(out).toEqual({ id: null });
    expect(JSON.parse(calls[0].body!.get("execution_options")!)).toEqual(["validate_only"]);
  });

  it("lecture de la pub source et du budget : champs demandés", async () => {
    const { w, calls } = writer([{ body: SOURCE }, { body: { adset: { daily_budget: "2000" } } }, { body: { data: [{ id: 5, name: "a" }] } }]);
    expect((await w.fetchAdForCopy("120003")).adsetId).toBe("2380001");
    expect(calls[0].method).toBe("GET");
    expect(calls[0].url.searchParams.get("fields")).toBe("adset_id,creative{object_story_spec,asset_feed_spec}");
    expect(await w.fetchAdBudget("120003")).toEqual({ dailyCents: 2000, lifetimeCents: null, level: "ensemble" });
    expect(calls[1].url.searchParams.get("fields")).toBe("adset{daily_budget,lifetime_budget},campaign{daily_budget,lifetime_budget}");
    expect(await w.listAdSetAds("2380001")).toEqual([{ id: "5", name: "a" }]);
    expect(calls[2].url.pathname).toBe("/v27.0/2380001/ads");
  });

  it("erreurs : contenu refusé (définitif), droits manquants, limitation ; jamais le jeton", async () => {
    const spec = copyableSpec(SOURCE).spec!;
    const rejected = writer([{ status: 400, body: { error: { message: `Invalid parameter ${TOKEN}`, code: 100, fbtrace_id: "T" } } }]);
    const e1 = await rejected.w.createPausedAd("123", { name: "x", adsetId: "1", spec }, { validateOnly: false }).catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(MetaWriteRejectedError);
    expect(String((e1 as Error).message)).not.toContain(TOKEN);

    const denied = writer([{ status: 403, body: { error: { message: "Requires ads_management permission", code: 200, type: "OAuthException" } } }]);
    const e2 = await denied.w.setAdStatus("120003", "PAUSED").catch((e: unknown) => e);
    expect(e2).toBeInstanceOf(MetaPermissionError);
    expect(String((e2 as Error).message)).toMatch(/ads_management/);

    const limited = writer([{ status: 400, body: { error: { message: "User request limit reached", code: 17 } } }]);
    const e3 = await limited.w.setAdStatus("120003", "PAUSED").catch((e: unknown) => e);
    expect(e3).toBeInstanceOf(MetaGraphError);
  });

  it("identifiants invalides refusés avant tout appel ; jeton absent : erreur claire", async () => {
    const { w, calls } = writer([]);
    await expect(w.setAdStatus("12/../34", "ACTIVE")).rejects.toBeInstanceOf(MetaPermissionError);
    await expect(w.createPausedAd("act_1", { name: "x", adsetId: "1", spec: copyableSpec(SOURCE).spec! }, { validateOnly: true })).rejects.toBeInstanceOf(MetaPermissionError);
    expect(calls).toHaveLength(0);
    const noToken = createMetaAdsWriter({ fetch: fakeFetch([]).impl, accessToken: "", appSecret: null, version: "v27.0" });
    await expect(noToken.setAdStatus("1", "PAUSED")).rejects.toThrow(/META_ADS_ACCESS_TOKEN/);
  });
});
