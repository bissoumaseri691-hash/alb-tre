/**
 * API Conversions pour le CRM : corps conforme à la documentation, identifiant de 17 chiffres
 * intact, rejet d'un événement sans bloquer les autres, accès refusé sans montrer le jeton.
 */
import { describe, expect, it } from "vitest";
import { buildCrmEventBody, createMetaCapiClient, isValidMetaLeadId } from "./capi";
import { MetaGraphError, MetaPermissionError } from "./graph";

const TOKEN = "jeton-capi-tres-secret";
const EVENT = { eventId: "crm-1-qualifie", stage: "qualifie" as const, eventTime: 1_764_900_000, metaLeadId: "12345678901234567" };

describe("corps de l'événement", () => {
  it("champs de la spécification ; lead_id de 17 chiffres écrit sans perte", () => {
    const body = buildCrmEventBody(EVENT);
    expect(body).toContain('"lead_id":12345678901234567}');
    // Un nombre JavaScript l'aurait arrondi :
    expect(String(Number("12345678901234567"))).not.toBe("12345678901234567");
    const parsed = JSON.parse(body.replace(/"lead_id":(\d+)/, '"lead_id":"$1"'));
    expect(parsed).toEqual({
      data: [
        {
          event_name: "Lead qualifié",
          event_time: 1_764_900_000,
          action_source: "system_generated",
          event_id: "crm-1-qualifie",
          custom_data: { event_source: "crm", lead_event_source: "In-house CRM" },
          user_data: { lead_id: "12345678901234567" },
        },
      ],
    });
    expect(JSON.parse(buildCrmEventBody(EVENT, "TEST123")).test_event_code).toBe("TEST123");
    expect(() => buildCrmEventBody({ ...EVENT, metaLeadId: "12345" })).toThrow(/15 à 17/);
    expect(isValidMetaLeadId("123456789012345")).toBe(true);
    expect(isValidMetaLeadId("site-abc")).toBe(false);
  });
});

describe("client", () => {
  function fake(status: number, body: unknown) {
    const calls: Array<{ url: URL; init: RequestInit }> = [];
    const impl = (async (input: URL | string, init?: RequestInit) => {
      calls.push({ url: new URL(String(input)), init: init ?? {} });
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;
    return { impl, calls };
  }

  it("POST /{pixel}/events en JSON ; réponse gardée", async () => {
    const { impl, calls } = fake(200, { events_received: 1, messages: [], fbtrace_id: "abc" });
    const client = createMetaCapiClient({ fetch: impl, accessToken: TOKEN, testEventCode: null, version: "v27.0" });
    expect(await client.sendCrmEvent("555", EVENT)).toEqual({ ok: true, response: { events_received: 1, fbtrace_id: "abc" } });
    expect(calls[0].url.pathname).toBe("/v27.0/555/events");
    expect(calls[0].init.method).toBe("POST");
    expect(String(calls[0].init.body)).toContain('"event_source":"crm"');
  });

  it("paramètre invalide : cet événement est rejeté ; jeton refusé : erreur définitive sans le jeton ; limite : passagère", async () => {
    const rejected = fake(400, { error: { message: "Invalid lead_id", code: 100, type: "OAuthException" } });
    expect(await createMetaCapiClient({ fetch: rejected.impl, accessToken: TOKEN, testEventCode: null }).sendCrmEvent("555", EVENT)).toEqual({
      ok: false,
      rejected: "Invalid lead_id",
    });

    const denied = fake(400, { error: { message: `Bad token ${TOKEN}`, code: 190, type: "OAuthException" } });
    const err = await createMetaCapiClient({ fetch: denied.impl, accessToken: TOKEN, testEventCode: null })
      .sendCrmEvent("555", EVENT)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MetaPermissionError);
    expect((err as Error).message).not.toContain(TOKEN);

    const limited = fake(400, { error: { message: "Too many", code: 4 } });
    const err2 = await createMetaCapiClient({ fetch: limited.impl, accessToken: TOKEN, testEventCode: null })
      .sendCrmEvent("555", EVENT)
      .catch((e: unknown) => e);
    expect(err2).toBeInstanceOf(MetaGraphError);
    expect(err2).not.toBeInstanceOf(MetaPermissionError);

    await expect(createMetaCapiClient({ fetch: limited.impl, accessToken: "" }).sendCrmEvent("555", EVENT)).rejects.toThrow(/META_CAPI_ACCESS_TOKEN/);
    await expect(createMetaCapiClient({ fetch: limited.impl, accessToken: TOKEN }).sendCrmEvent("pixel", EVENT)).rejects.toThrow(/pixel/);
  });
});
