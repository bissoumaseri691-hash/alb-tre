import { describe, expect, it } from "vitest";
import {
  classifyKey,
  MAX_SCRUB_LENGTH,
  REDACTED,
  scrubBreadcrumb,
  scrubEvent,
  scrubLog,
  scrubRecord,
  scrubText,
  scrubValue,
  type ScrubbableEvent,
} from "./scrub";

describe("scrubText — emails", () => {
  it.each([
    "jean.dupont@example.fr",
    "Marie-Claire+devis@sous.domaine.example.com",
    "contact_77@nettoyage-melun.fr",
  ])("masque %s", (email) => {
    const out = scrubText(`Envoi impossible à ${email} : boîte pleine`);
    expect(out).toBe(`Envoi impossible à ${REDACTED.email} : boîte pleine`);
  });

  it("masque plusieurs emails dans un même texte", () => {
    expect(scrubText("a@b.fr et c@d.com")).toBe(`${REDACTED.email} et ${REDACTED.email}`);
  });
});

describe("scrubText — téléphones français", () => {
  it.each([
    "06 12 34 56 78",
    "06.12.34.56.78",
    "06-12-34-56-78",
    "0612345678",
    "01 64 00 00 00",
    "+33 6 12 34 56 78",
    "+33612345678",
    "0033612345678",
    "+33 (0)6 12 34 56 78",
    "+33 1 64 00 00 00",
  ])("masque %s", (phone) => {
    expect(scrubText(`Appeler le ${phone} demain`)).toBe(`Appeler le ${REDACTED.phone} demain`);
  });

  it("masque aussi un numéro étranger au format E.164", () => {
    expect(scrubText("numéro +447911123456")).toBe(`numéro ${REDACTED.phone}`);
  });

  it("ne masque pas les identifiants longs (lead Meta, UUID) ni les montants", () => {
    const text =
      "lead 120214567890123456 uuid 0f8fad5b-d9cb-469f-a165-70867728950e total 12500 centimes surface 85 m² code postal 77000";
    expect(scrubText(text)).toBe(text);
  });

  it("ne masque pas une date ni une heure", () => {
    const text = "Reçu le 2026-11-09 à 08:30:15";
    expect(scrubText(text)).toBe(text);
  });
});

describe("scrubText — secrets et jetons", () => {
  it("masque le mot de passe d'une chaîne de connexion Postgres", () => {
    const out = scrubText(
      "connexion refusée postgresql://postgres.abcdef:S3cr3t-P4ss@aws-0-eu-west-3.pooler.supabase.com:6543/postgres",
    );
    expect(out).toBe(
      `connexion refusée postgresql://postgres.abcdef:${REDACTED.secret}@aws-0-eu-west-3.pooler.supabase.com:6543/postgres`,
    );
    expect(out).not.toContain("S3cr3t");
  });

  it("masque les en-têtes d'autorisation", () => {
    expect(scrubText("Authorization: Bearer abcdefghijklmnop")).toBe(`Authorization: ${REDACTED.secret}`);
    expect(scrubText("token Bearer abcdefghijklmnop expiré")).toBe(`token Bearer ${REDACTED.secret} expiré`);
  });

  it.each([
    ["Anthropic", "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUv"],
    ["Supabase", "sb_secret_AbCdEfGhIjKlMnOp"],
    ["Resend", "re_AbCdEfGh_IjKlMnOpQrStUvWx"],
    ["Brevo", "xkeysib-0123456789abcdef0123456789abcdef"],
    ["Meta", "EAAGm0PX4ZCpsBAKZCZBabcdefghij"],
    ["Sentry", "sntrys_eyJpYXQiOjE3MDAwMDAwMDB9_abc"],
    ["Inngest", "signkey-prod-0123456789abcdef"],
    ["Telegram", "1234567890:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw"],
  ])("masque une clé %s", (_name, secret) => {
    const out = scrubText(`clé ${secret} refusée`);
    expect(out).not.toContain(secret);
    expect(out).toContain(REDACTED.secret);
  });

  it("masque le jeton de bot dans une URL d'API Telegram", () => {
    expect(scrubText("POST https://api.telegram.org/bot1234567890:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw/sendMessage")).toBe(
      `POST https://api.telegram.org/bot${REDACTED.secret}/sendMessage`,
    );
  });

  it("masque un JWT", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    expect(scrubText(`session ${jwt}`)).toBe(`session ${REDACTED.secret}`);
  });

  it("masque les jetons des liens publics (complément, désinscription)", () => {
    expect(scrubText("GET /completer/eyAbc.def-123?x=1")).toBe(`GET /completer/${REDACTED.token}?x=1`);
    expect(scrubText("https://app.example.fr/desinscription/abc123def")).toBe(
      `https://app.example.fr/desinscription/${REDACTED.token}`,
    );
  });

  it("masque les paramètres d'URL sensibles mais garde les autres", () => {
    expect(scrubText("/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=abc&hub.challenge=123")).toBe(
      `/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=${REDACTED.token}&hub.challenge=${REDACTED.token}`,
    );
    expect(scrubText("/desinscription?token=abc.def&canal=email")).toBe(
      `/desinscription?token=${REDACTED.token}&canal=email`,
    );
    expect(scrubText("https://graph.facebook.com/v27.0/123?access_token=EAAB")).toBe(
      `https://graph.facebook.com/v27.0/123?access_token=${REDACTED.token}`,
    );
    // `postcode` n'est pas `code`.
    expect(scrubText("/demande?postcode=77000")).toBe("/demande?postcode=77000");
  });

  it("masque les adresses IPv4", () => {
    expect(scrubText("client 192.168.1.42 bloqué")).toBe(`client ${REDACTED.ip} bloqué`);
  });

  it("tronque les textes trop longs", () => {
    const out = scrubText(`${"x".repeat(MAX_SCRUB_LENGTH + 500)} a@b.fr`);
    expect(out.length).toBeLessThan(MAX_SCRUB_LENGTH + 20);
    expect(out.endsWith("…[tronqué]")).toBe(true);
  });

  it("reste rapide sur des entrées pathologiques (pas de retour arrière quadratique)", () => {
    const inputs = [
      "A".repeat(200_000),
      "1".repeat(MAX_SCRUB_LENGTH),
      "a.b-".repeat(MAX_SCRUB_LENGTH / 4),
      "x.".repeat(MAX_SCRUB_LENGTH / 2) + "@",
      "https://a:b".repeat(MAX_SCRUB_LENGTH / 11),
    ];
    const start = performance.now();
    for (const input of inputs) scrubText(input);
    // Mesuré à quelques millisecondes ; la version quadratique dépassait la minute.
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it("laisse intact un texte sans donnée sensible", () => {
    const text = "Agent collecte : sortie IA invalide (2 tentatives), statut a_completer";
    expect(scrubText(text)).toBe(text);
  });
});

describe("classifyKey", () => {
  it.each([
    ["email", "personal"],
    ["emailNormalized", "personal"],
    ["phone_e164", "personal"],
    ["telephone", "personal"],
    ["addressLabel", "personal"],
    ["adresse", "personal"],
    ["lastName", "personal"],
    ["firstName", "personal"],
    ["lat", "personal"],
    ["customerMessage", "personal"],
    ["rawPayload", "personal"],
    ["password", "secret"],
    ["accessToken", "secret"],
    ["TOKEN_SIGNING_SECRET", "secret"],
    ["x-hub-signature-256", "secret"],
    ["Cookie", "secret"],
    ["SENTRY_DSN", "secret"],
  ] as const)("%s -> %s", (key, verdict) => {
    expect(classifyKey(key)).toBe(verdict);
  });

  it.each(["leadId", "agent", "step", "status", "inputTokens", "outputTokens", "maxTokens", "service", "idempotencyKey", "name"])(
    "%s n'est pas sensible",
    (key) => {
      expect(classifyKey(key)).toBeNull();
    },
  );
});

describe("scrubValue", () => {
  it("masque les clés sensibles et le texte libre en profondeur, sans modifier l'entrée", () => {
    const input = {
      leadId: "0f8fad5b-d9cb-469f-a165-70867728950e",
      contact: { email: "a@b.fr", phoneE164: "+33612345678", city: "Melun", lat: 48.54, consentAt: null },
      note: "rappeler au 06 12 34 56 78",
      usage: { inputTokens: 1200, outputTokens: 300 },
      apiKey: "sk-ant-xxx",
      notifications: { emailRecapActif: true },
      list: ["x@y.fr", 42, false],
    };
    const snapshot = structuredClone(input);
    const out = scrubValue(input);
    expect(out).toEqual({
      leadId: "0f8fad5b-d9cb-469f-a165-70867728950e",
      contact: { email: REDACTED.filtered, phoneE164: REDACTED.filtered, city: "Melun", lat: REDACTED.filtered, consentAt: null },
      note: `rappeler au ${REDACTED.phone}`,
      usage: { inputTokens: 1200, outputTokens: 300 },
      apiKey: REDACTED.secret,
      notifications: { emailRecapActif: true },
      list: [REDACTED.email, 42, false],
    });
    expect(input).toEqual(snapshot);
  });

  it("masque entièrement un objet rangé sous une clé sensible", () => {
    expect(scrubValue({ rawPayload: { full_name: "Jean Dupont", email: "a@b.fr" } })).toEqual({
      rawPayload: REDACTED.filtered,
    });
  });

  it("gère les références circulaires sans boucler", () => {
    const a: Record<string, unknown> = { name: "a" };
    a.self = a;
    expect(scrubValue(a)).toEqual({ name: "a", self: REDACTED.circular });
  });

  it("garde une référence partagée (non circulaire)", () => {
    const shared = { step: "geocodage" };
    expect(scrubValue({ a: shared, b: shared })).toEqual({ a: shared, b: shared });
  });

  it("limite la profondeur", () => {
    let deep: Record<string, unknown> = { v: 1 };
    for (let i = 0; i < 20; i++) deep = { child: deep };
    const json = JSON.stringify(scrubValue(deep));
    expect(json).toContain(REDACTED.tooDeep);
  });

  it("décrit une erreur imbriquée avec message, pile et cause masqués", () => {
    const err = new Error("échec pour a@b.fr", { cause: new Error("tel 0612345678") });
    const out = scrubValue({ err }) as { err: { name: string; message: string; stack?: string; cause: { message: string } } };
    expect(out.err.name).toBe("Error");
    expect(out.err.message).toBe(`échec pour ${REDACTED.email}`);
    expect(out.err.stack).not.toContain("a@b.fr");
    expect(out.err.cause.message).toBe(`tel ${REDACTED.phone}`);
  });

  it("supprime les fonctions et convertit Map, Set et URL", () => {
    const out = scrubValue({
      fn: () => 1,
      map: new Map([["email", "a@b.fr"]]),
      set: new Set(["0612345678"]),
      url: new URL("https://x.fr/completer/abc"),
    });
    expect(out).toEqual({
      fn: undefined,
      map: { email: REDACTED.filtered },
      set: [REDACTED.phone],
      url: `https://x.fr/completer/${REDACTED.token}`,
    });
  });

  it("scrubRecord renvoie toujours un objet", () => {
    expect(scrubRecord({ a: "a@b.fr" })).toEqual({ a: REDACTED.email });
  });
});

describe("scrubEvent", () => {
  it("masque message, exceptions, fils d'Ariane, extra, contextes, étiquettes, requête et utilisateur", () => {
    const event: ScrubbableEvent = {
      message: "Erreur pour a@b.fr",
      transaction: "GET /completer/abc123",
      logentry: { message: "envoi à %s", params: ["0612345678"] },
      exception: {
        values: [
          {
            value: "SMS refusé pour +33612345678",
            stacktrace: { frames: [{ vars: { phone: "+33612345678", step: "envoi" } }] },
          },
        ],
      },
      breadcrumbs: [
        { message: "console: contact a@b.fr", data: { url: "/desinscription?token=secret123" } },
        { message: "navigation" },
      ],
      extra: { contact: { email: "a@b.fr" }, leadId: "L1" },
      contexts: { trace: { trace_id: "abc" }, lead: { addressLabel: "1 rue X 77000 Melun" } },
      tags: { agent: "collecte", destinataire: "a@b.fr" },
      request: {
        url: "https://app.fr/completer/jeton-signe",
        query_string: "token=abc&x=1",
        data: { email: "a@b.fr", message: "bonjour" },
        cookies: { "sb-access-token": "xyz" },
        headers: {
          "user-agent": "Mozilla/5.0",
          cookie: "sb=1",
          authorization: "Bearer abcdefghijkl",
          "x-forwarded-for": "1.2.3.4",
          "x-hub-signature-256": "sha256=abc",
          referer: "https://app.fr/completer/jeton-signe",
        },
      },
      user: { id: "user-1", email: "a@b.fr", ip_address: "1.2.3.4", username: "jean" },
    };

    const out = scrubEvent(event);
    expect(out).toBe(event);
    expect(out.message).toBe(`Erreur pour ${REDACTED.email}`);
    expect(out.transaction).toBe(`GET /completer/${REDACTED.token}`);
    expect(out.logentry?.params).toEqual([REDACTED.phone]);
    expect(out.exception?.values?.[0]?.value).toBe(`SMS refusé pour ${REDACTED.phone}`);
    expect(out.exception?.values?.[0]?.stacktrace?.frames?.[0]?.vars).toEqual({ phone: REDACTED.filtered, step: "envoi" });
    expect(out.breadcrumbs?.[0]).toEqual({
      message: `console: contact ${REDACTED.email}`,
      data: { url: `/desinscription?token=${REDACTED.token}` },
    });
    expect(out.breadcrumbs?.[1]).toEqual({ message: "navigation" });
    expect(out.extra).toEqual({ contact: { email: REDACTED.filtered }, leadId: "L1" });
    expect(out.contexts).toEqual({ trace: { trace_id: "abc" }, lead: { addressLabel: REDACTED.filtered } });
    expect(out.tags).toEqual({ agent: "collecte", destinataire: REDACTED.email });
    expect(out.request).toEqual({
      url: `https://app.fr/completer/${REDACTED.token}`,
      query_string: `token=${REDACTED.token}&x=1`,
      data: REDACTED.filtered,
      headers: { "user-agent": "Mozilla/5.0", referer: `https://app.fr/completer/${REDACTED.token}` },
    });
    expect(out.user).toEqual({ id: "user-1" });

    const serialized = JSON.stringify(out);
    expect(serialized).not.toContain("a@b.fr");
    expect(serialized).not.toContain("612345678");
    expect(serialized).not.toContain("jeton-signe");
    expect(serialized).not.toContain("1.2.3.4");
  });

  it("masque une chaîne de requête objet", () => {
    const out = scrubEvent({ request: { query_string: { token: "abc", page: "2" } } });
    expect(out.request?.query_string).toEqual({ token: REDACTED.secret, page: "2" });
  });

  it("supprime un utilisateur sans identifiant", () => {
    expect(scrubEvent({ user: { email: "a@b.fr" } }).user).toEqual({});
  });

  it("accepte un événement minimal", () => {
    expect(scrubEvent({})).toEqual({});
  });
});

describe("scrubBreadcrumb et scrubLog", () => {
  it("masque un fil d'Ariane", () => {
    expect(scrubBreadcrumb({ message: "GET https://x.fr/?access_token=abc", data: { email: "a@b.fr" } })).toEqual({
      message: `GET https://x.fr/?access_token=${REDACTED.token}`,
      data: { email: REDACTED.filtered },
    });
  });

  it("masque un journal structuré", () => {
    expect(scrubLog({ message: "contact a@b.fr", attributes: { phone: "0612345678", count: 2 } })).toEqual({
      message: `contact ${REDACTED.email}`,
      attributes: { phone: REDACTED.filtered, count: 2 },
    });
  });
});
