import { afterEach, describe, expect, it, vi } from "vitest";
import { __resetEnvForTests } from "@/lib/env";
import { createWhatsAppClient, templateParam, WhatsAppError } from "./whatsapp";

const TOKEN = "EAAG-jeton-secret-factice";

function fakeFetch(status: number, body: unknown) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

afterEach(() => {
  vi.unstubAllEnvs();
  __resetEnvForTests();
});

describe("client WhatsApp (API Cloud de Meta)", () => {
  it("envoie un modèle : corps, bouton URL dynamique, jeton en en-tête", async () => {
    const f = fakeFetch(200, { messaging_product: "whatsapp", contacts: [{ wa_id: "33611223344" }], messages: [{ id: "wamid.ABC" }] });
    const client = createWhatsAppClient({ token: TOKEN, phoneNumberId: "123456789012345", version: "v27.0", fetch: f.fn });
    expect(client.configured).toBe(true);
    expect(
      await client.sendTemplate({ to: "33611223344", template: "alerte_nouvelle_demande", language: "fr", bodyParams: ["Camille", "Vitres", "Avon"], urlSuffix: "abc" }),
    ).toEqual({ messageId: "wamid.ABC" });
    expect(f.calls[0].url).toBe("https://graph.facebook.com/v27.0/123456789012345/messages");
    expect((f.calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(f.calls[0].init.body))).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "33611223344",
      type: "template",
      template: {
        name: "alerte_nouvelle_demande",
        language: { code: "fr" },
        components: [
          { type: "body", parameters: [{ type: "text", text: "Camille" }, { type: "text", text: "Vitres" }, { type: "text", text: "Avon" }] },
          { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "abc" }] },
        ],
      },
    });
  });

  it("erreur de Meta : message clair, sans le jeton", async () => {
    const f = fakeFetch(400, { error: { message: "(#132001) Template name does not exist in the translation", code: 132001 } });
    const client = createWhatsAppClient({ token: TOKEN, phoneNumberId: "123456789012345", version: "v27.0", fetch: f.fn });
    const err = await client.sendTemplate({ to: "33611223344", template: "inconnu", language: "fr", bodyParams: ["x"] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WhatsAppError);
    expect((err as WhatsAppError).code).toBe(132001);
    expect((err as Error).message).toContain("HTTP 400");
    expect((err as Error).message).not.toContain(TOKEN);
  });

  it("non configuré, destinataire ou version invalides : aucun appel réseau", async () => {
    const f = fakeFetch(200, {});
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "");
    vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "");
    __resetEnvForTests();
    const off = createWhatsAppClient({ fetch: f.fn });
    expect(off.configured).toBe(false);
    await expect(off.sendTemplate({ to: "33611223344", template: "t", language: "fr", bodyParams: ["x"] })).rejects.toThrow("pas configuré");
    const on = createWhatsAppClient({ token: TOKEN, phoneNumberId: "123456789012345", version: "v27.0", fetch: f.fn });
    await expect(on.sendTemplate({ to: "+33 6 11", template: "t", language: "fr", bodyParams: ["x"] })).rejects.toThrow("destinataire");
    const badVersion = createWhatsAppClient({ token: TOKEN, phoneNumberId: "123456789012345", version: "27/../x", fetch: f.fn });
    await expect(badVersion.sendTemplate({ to: "33611223344", template: "t", language: "fr", bodyParams: ["x"] })).rejects.toThrow("Version");
    expect(f.calls).toHaveLength(0);
  });

  it("valeur de variable : sans saut de ligne ni espaces multiples, jamais vide, bornée", () => {
    expect(templateParam("Camille\n\tMartin    Jr", "?")).toBe("Camille Martin Jr");
    expect(templateParam("   ", "Prénom non indiqué")).toBe("Prénom non indiqué");
    expect(templateParam(null, "x")).toBe("x");
    expect(templateParam("a".repeat(100), "x")).toHaveLength(60);
  });
});
