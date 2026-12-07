import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreateEmailOptions, CreateEmailRequestOptions, CreateEmailResponse } from "resend";
import {
  BREVO_SMS_ENDPOINT,
  createBrevoSmsProvider,
  createFakeEmailProvider,
  createFakeSmsProvider,
  createResendEmailProvider,
  ProviderConfigError,
  ProviderError,
  type ResendEmailsClient,
} from "./providers";
import { resetEnvCache } from "./test-fixtures";

const EMAIL = {
  to: "marie@exemple.fr",
  subject: "Votre demande",
  text: "Assistant automatique de S : bonjour",
  idempotencyKey: "lead-1/accuse/email",
  headers: { "List-Unsubscribe": "<https://app.exemple.fr/desinscription/un-clic?t=abc>" },
};
const SMS = { to: "+33612345678", text: "Assistant automatique de S : bonjour", idempotencyKey: "lead-1/accuse/sms" };

function fakeResend(response: CreateEmailResponse = { data: { id: "re_123" }, error: null, headers: null }) {
  const calls: Array<{ payload: CreateEmailOptions; options?: CreateEmailRequestOptions }> = [];
  const client: ResendEmailsClient & { calls: typeof calls } = {
    calls,
    emails: {
      async send(payload, options) {
        calls.push({ payload, options });
        return response;
      },
    },
  };
  return client;
}

function fakeFetch(status: number, body: unknown) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return Object.assign(fn, { calls });
}

beforeEach(() => {
  vi.stubEnv("APP_ENV", "test");
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("BREVO_API_KEY", "");
  vi.stubEnv("EMAIL_FROM", "");
  vi.stubEnv("SMS_SENDER", "");
  vi.stubEnv("EMAIL_REDIRECT_TO", "");
  vi.stubEnv("SMS_REDIRECT_TO", "");
  resetEnvCache();
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe("Resend (email)", () => {
  it("production : envoie au vrai destinataire avec la clé d'idempotence et les en-têtes", async () => {
    const client = fakeResend();
    const provider = createResendEmailProvider({ client, appEnv: "production", from: "Société <contact@exemple.fr>" });
    expect(await provider.send(EMAIL)).toEqual({ providerId: "re_123" });
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0].options).toEqual({ idempotencyKey: EMAIL.idempotencyKey });
    expect(client.calls[0].payload).toMatchObject({
      from: "Société <contact@exemple.fr>",
      to: "marie@exemple.fr",
      subject: "Votre demande",
      text: EMAIL.text,
      headers: EMAIL.headers,
    });
    expect(client.calls[0].payload).not.toHaveProperty("replyTo");
  });

  it("adresse de réponse : transmise à Resend quand elle est fournie", async () => {
    const client = fakeResend();
    const provider = createResendEmailProvider({ client, appEnv: "production", from: "Société <devis@exemple.fr>" });
    await provider.send({ ...EMAIL, replyTo: "patron@exemple.fr" });
    expect(client.calls[0].payload).toMatchObject({ from: "Société <devis@exemple.fr>", replyTo: "patron@exemple.fr" });
  });

  it("staging : redirige tout vers EMAIL_REDIRECT_TO", async () => {
    vi.stubEnv("APP_ENV", "staging");
    vi.stubEnv("EMAIL_REDIRECT_TO", "Boite-Test@exemple.fr");
    vi.stubEnv("EMAIL_FROM", "contact@exemple.fr");
    resetEnvCache();
    const client = fakeResend();
    await createResendEmailProvider({ client }).send(EMAIL);
    expect(client.calls[0].payload.to).toBe("boite-test@exemple.fr");
    expect(client.calls[0].payload.subject).toBe("[staging] Votre demande");
  });

  it("staging sans redirection : refuse d'envoyer", async () => {
    vi.stubEnv("APP_ENV", "staging");
    vi.stubEnv("EMAIL_FROM", "contact@exemple.fr");
    resetEnvCache();
    const client = fakeResend();
    await expect(createResendEmailProvider({ client }).send(EMAIL)).rejects.toThrow(/EMAIL_REDIRECT_TO/);
    expect(client.calls).toHaveLength(0);
  });

  it("test/développement sans clé d'API : erreur claire", async () => {
    await expect(createResendEmailProvider().send(EMAIL)).rejects.toBeInstanceOf(ProviderConfigError);
    await expect(createResendEmailProvider().send(EMAIL)).rejects.toThrow(/RESEND_API_KEY.*factice|simulation/);
    vi.stubEnv("APP_ENV", "development");
    resetEnvCache();
    await expect(createResendEmailProvider().send(EMAIL)).rejects.toThrow(/développement|development/);
  });

  it("exige un expéditeur", async () => {
    await expect(createResendEmailProvider({ client: fakeResend(), appEnv: "production" }).send(EMAIL)).rejects.toThrow(
      /EMAIL_FROM/,
    );
  });

  it("transforme une erreur Resend en ProviderError nettoyée", async () => {
    const client = fakeResend({
      data: null,
      error: { name: "validation_error", statusCode: 422, message: "Invalid `to` field: marie@exemple.fr" },
      headers: null,
    });
    const provider = createResendEmailProvider({ client, appEnv: "production", from: "a@exemple.fr" });
    const err = await provider.send(EMAIL).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).message).toContain("validation_error");
    expect((err as ProviderError).message).not.toContain("marie@exemple.fr");
    expect((err as ProviderError).status).toBe(422);
  });
});

describe("Brevo (SMS)", () => {
  it("production : POST sur l'API transactionnelle avec api-key, numéro sans « + »", async () => {
    const fetch = fakeFetch(201, { messageId: 1511882900100020 });
    const provider = createBrevoSmsProvider({ fetch, apiKey: "xkeysib-test", sender: "Nettoyage", appEnv: "production" });
    expect(await provider.send(SMS)).toEqual({ providerId: "1511882900100020" });
    expect(fetch.calls).toHaveLength(1);
    const { url, init } = fetch.calls[0];
    expect(url).toBe(BREVO_SMS_ENDPOINT);
    expect(url).toBe("https://api.brevo.com/v3/transactionalSMS/send");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ "api-key": "xkeysib-test", "content-type": "application/json", accept: "application/json" });
    expect(JSON.parse(String(init.body))).toEqual({
      sender: "Nettoyage",
      recipient: "33612345678",
      content: SMS.text,
      type: "transactional",
      unicodeEnabled: false,
    });
  });

  it("active l'Unicode seulement si le texte sort de l'alphabet GSM-7", async () => {
    const fetch = fakeFetch(201, { messageId: 1 });
    const provider = createBrevoSmsProvider({ fetch, apiKey: "k", sender: "Nettoyage", appEnv: "production" });
    await provider.send({ ...SMS, text: "Merci, à bientôt" });
    expect(JSON.parse(String(fetch.calls[0].init.body)).unicodeEnabled).toBe(true);
  });

  it("staging : redirige tout vers SMS_REDIRECT_TO", async () => {
    vi.stubEnv("APP_ENV", "staging");
    vi.stubEnv("SMS_REDIRECT_TO", "07 00 00 00 01");
    resetEnvCache();
    const fetch = fakeFetch(201, { messageId: 7 });
    await createBrevoSmsProvider({ fetch, apiKey: "k", sender: "Nettoyage" }).send(SMS);
    expect(JSON.parse(String(fetch.calls[0].init.body)).recipient).toBe("33700000001");
  });

  it("staging sans redirection : refuse d'envoyer", async () => {
    vi.stubEnv("APP_ENV", "staging");
    resetEnvCache();
    const fetch = fakeFetch(201, { messageId: 7 });
    await expect(createBrevoSmsProvider({ fetch, apiKey: "k", sender: "Nettoyage" }).send(SMS)).rejects.toThrow(
      /SMS_REDIRECT_TO/,
    );
    expect(fetch.calls).toHaveLength(0);
  });

  it("sans clé d'API : erreur claire, aucun appel réseau", async () => {
    const fetch = fakeFetch(201, { messageId: 7 });
    await expect(createBrevoSmsProvider({ fetch, sender: "Nettoyage" }).send(SMS)).rejects.toThrow(/BREVO_API_KEY/);
    expect(fetch.calls).toHaveLength(0);
  });

  it("refuse un expéditeur invalide", async () => {
    const fetch = fakeFetch(201, { messageId: 7 });
    await expect(
      createBrevoSmsProvider({ fetch, apiKey: "k", sender: "Nom beaucoup trop long", appEnv: "production" }).send(SMS),
    ).rejects.toThrow(/SMS_SENDER/);
  });

  it("transforme une erreur HTTP en ProviderError sans la clé d'API", async () => {
    const fetch = fakeFetch(400, { code: "invalid_parameter", message: "Invalid recipient +33612345678" });
    const provider = createBrevoSmsProvider({ fetch, apiKey: "xkeysib-secret-123", sender: "Nettoyage", appEnv: "production" });
    const err = await provider.send(SMS).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    const message = (err as Error).message;
    expect(message).toContain("HTTP 400");
    expect(message).toContain("invalid_parameter");
    expect(message).not.toContain("xkeysib-secret-123");
    expect(message).not.toContain("612345678");
  });

  it("échec réseau : ProviderError générique", async () => {
    const failing = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    const provider = createBrevoSmsProvider({ fetch: failing, apiKey: "k", sender: "Nettoyage", appEnv: "production" });
    await expect(provider.send(SMS)).rejects.toThrow(/échec réseau/);
  });

  it("réponse inattendue : erreur", async () => {
    const fetch = fakeFetch(201, { ok: true });
    const provider = createBrevoSmsProvider({ fetch, apiKey: "k", sender: "Nettoyage", appEnv: "production" });
    await expect(provider.send(SMS)).rejects.toThrow(/messageId/);
  });
});

describe("faux fournisseurs", () => {
  it("gardent la trace et peuvent échouer à la demande", async () => {
    const email = createFakeEmailProvider();
    email.failNext(1);
    await expect(email.send(EMAIL)).rejects.toThrow();
    await email.send(EMAIL);
    expect(email.calls).toBe(2);
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0].headers).toEqual(EMAIL.headers);

    const sms = createFakeSmsProvider();
    expect(await sms.send(SMS)).toEqual({ providerId: "fake-sms-1" });
    expect(sms.sent).toEqual([SMS]);
  });
});
