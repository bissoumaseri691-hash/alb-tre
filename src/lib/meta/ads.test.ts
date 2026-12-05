/**
 * Lecture des résultats publicitaires : montants sans flottant, comptage des leads, requête
 * conforme à la documentation (niveau pub, un jour par ligne), pages suivies seulement chez Meta,
 * erreurs classées sans jamais montrer le jeton.
 */
import { describe, expect, it } from "vitest";
import { createMetaAdsClient, leadsFromActions, moneyToCents, parseInsightRow } from "./ads";
import { MetaGraphError, MetaPermissionError } from "./graph";

const TOKEN = "jeton-systeme-tres-secret";

function fakeFetch(responses: Array<{ status?: number; body: unknown }>) {
  const urls: URL[] = [];
  const impl = (async (input: URL | string) => {
    urls.push(new URL(String(input)));
    const next = responses.shift();
    if (!next) throw new Error("aucune réponse prévue");
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
  }) as typeof fetch;
  return { impl, urls };
}

const ROW = {
  date_start: "2026-12-04",
  date_stop: "2026-12-04",
  campaign_id: "120001",
  campaign_name: "Vitres Melun",
  adset_id: "120002",
  adset_name: "Melun 15 km",
  ad_id: "120003",
  ad_name: "Avant/après",
  spend: "23.4",
  impressions: "3150",
  clicks: "41",
  actions: [
    { action_type: "link_click", value: "41" },
    { action_type: "lead", value: "5" },
    { action_type: "leadgen_grouped", value: "4" },
  ],
  account_currency: "EUR",
};

describe("montants et leads", () => {
  it("montant de Meta → centimes, sans flottant", () => {
    expect(moneyToCents("5339.5")).toBe(533_950);
    expect(moneyToCents("12")).toBe(1_200);
    expect(moneyToCents("0.125")).toBe(13);
    expect(moneyToCents("0.124")).toBe(12);
    expect(moneyToCents("19.99")).toBe(1_999);
    expect(moneyToCents(7)).toBe(700);
    expect(moneyToCents("-3")).toBe(0);
    expect(moneyToCents("abc")).toBe(0);
  });

  it("leads : formulaires instantanés d'abord, sans double compte", () => {
    expect(leadsFromActions(ROW.actions)).toBe(4);
    expect(leadsFromActions([{ action_type: "lead", value: "2" }])).toBe(2);
    expect(leadsFromActions([{ action_type: "link_click", value: "9" }])).toBe(0);
    expect(leadsFromActions(null)).toBe(0);
  });

  it("ligne de résultats validée", () => {
    expect(parseInsightRow(ROW)).toEqual({
      date: "2026-12-04",
      campaignId: "120001",
      campaignName: "Vitres Melun",
      adsetId: "120002",
      adsetName: "Melun 15 km",
      adId: "120003",
      adName: "Avant/après",
      spendCents: 2_340,
      impressions: 3_150,
      clicks: 41,
      leads: 4,
      currency: "EUR",
    });
    expect(parseInsightRow({ ...ROW, date_start: "hier" })).toBeNull();
  });
});

describe("client", () => {
  it("requête documentée (niveau pub, un jour par ligne), pages suivies seulement chez Meta", async () => {
    const { impl, urls } = fakeFetch([
      { body: { data: [ROW], paging: { next: `https://graph.facebook.com/v27.0/act_123/insights?after=abc&access_token=${TOKEN}` } } },
      { body: { data: [{ ...ROW, date_start: "2026-12-05", spend: "1" }], paging: { next: "https://pirate.example/next" } } },
    ]);
    const client = createMetaAdsClient({ fetch: impl, accessToken: TOKEN, appSecret: null, version: "v27.0" });
    const rows = await client.fetchDailyAdInsights("123", "2026-12-02", "2026-12-05");
    expect(rows.map((r) => [r.date, r.spendCents])).toEqual([
      ["2026-12-04", 2_340],
      ["2026-12-05", 100],
    ]);
    expect(urls).toHaveLength(2);
    expect(urls[0].pathname).toBe("/v27.0/act_123/insights");
    expect(urls[0].searchParams.get("level")).toBe("ad");
    expect(urls[0].searchParams.get("time_increment")).toBe("1");
    expect(JSON.parse(urls[0].searchParams.get("time_range")!)).toEqual({ since: "2026-12-02", until: "2026-12-05" });
    expect(urls[0].searchParams.get("fields")).toContain("actions");
    expect(urls[1].host).toBe("graph.facebook.com");
  });

  it("statut des pubs et motifs de refus", async () => {
    const { impl, urls } = fakeFetch([
      {
        body: {
          data: [
            { id: "1", name: "Pub A", effective_status: "ACTIVE" },
            { id: "2", name: "Pub B", effective_status: "DISAPPROVED", ad_review_feedback: { global: { "Promesse": "Promesse non vérifiable" } } },
          ],
        },
      },
    ]);
    const client = createMetaAdsClient({ fetch: impl, accessToken: TOKEN, appSecret: null, version: "v27.0" });
    expect(await client.fetchAdStatuses("123")).toEqual([
      { id: "1", name: "Pub A", effectiveStatus: "ACTIVE", reasons: [] },
      { id: "2", name: "Pub B", effectiveStatus: "DISAPPROVED", reasons: ["Promesse non vérifiable"] },
    ]);
    expect(urls[0].pathname).toBe("/v27.0/act_123/ads");
  });

  it("erreurs : accès refusé définitif, limitation passagère ; jamais le jeton dans le message", async () => {
    const denied = fakeFetch([{ status: 400, body: { error: { message: `Invalid token ${TOKEN}`, type: "OAuthException", code: 190 } } }]);
    const err = await createMetaAdsClient({ fetch: denied.impl, accessToken: TOKEN, appSecret: null, version: "v27.0" })
      .fetchDailyAdInsights("123", "2026-12-01", "2026-12-01")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MetaPermissionError);
    expect((err as Error).message).toContain("ads_read");
    expect((err as Error).message).not.toContain(TOKEN);

    const limited = fakeFetch([{ status: 400, body: { error: { message: "Too many calls", code: 80004 } } }]);
    const err2 = await createMetaAdsClient({ fetch: limited.impl, accessToken: TOKEN, appSecret: null, version: "v27.0" })
      .fetchAdStatuses("123")
      .catch((e: unknown) => e);
    expect(err2).toBeInstanceOf(MetaGraphError);
    expect(err2).not.toBeInstanceOf(MetaPermissionError);
  });

  it("réglages faux refusés avant tout appel", async () => {
    const { impl, urls } = fakeFetch([]);
    const client = createMetaAdsClient({ fetch: impl, accessToken: TOKEN, appSecret: null, version: "v27.0" });
    await expect(client.fetchDailyAdInsights("act_123", "2026-12-01", "2026-12-01")).rejects.toThrow(/chiffres/);
    await expect(client.fetchDailyAdInsights("123", "hier", "2026-12-01")).rejects.toThrow(/Dates/);
    await expect(createMetaAdsClient({ fetch: impl, accessToken: "", appSecret: null }).fetchAdStatuses("123")).rejects.toThrow(/META_ADS_ACCESS_TOKEN/);
    expect(urls).toEqual([]);
  });
});
