import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderConfigError, ProviderError } from "./providers";
import {
  createSmtpEmailProvider,
  isSmtpConfigured,
  resolveSmtpConfig,
  senderAddress,
  smtpTransportOptions,
  stableMessageId,
  type SmtpMail,
  type SmtpSendInfo,
  type SmtpTransportLike,
} from "./smtp";
import { resetEnvCache, testEnvValues } from "./test-fixtures";

const PASSWORD = "mot-de-passe-de-la-boite-IONOS";

function fakeTransport(result: SmtpSendInfo | Error = { messageId: "<serveur@exemple.fr>", accepted: ["x"], rejected: [] }) {
  const sent: SmtpMail[] = [];
  const transport: SmtpTransportLike & { sent: SmtpMail[] } = {
    sent,
    async sendMail(mail) {
      sent.push(mail);
      if (result instanceof Error) throw result;
      return result;
    },
  };
  return transport;
}

const MESSAGE = {
  to: "contact@syndic-exemple.fr",
  subject: "Vitres des parties communes – Albâtre",
  text: "Bonjour,",
  idempotencyKey: "prospection:11111111-1111-4111-8111-111111111111",
  headers: { "List-Unsubscribe": "<https://app.exemple.fr/desinscription/un-clic?t=x>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
};

function stubSmtpEnv(extra: Record<string, string> = {}) {
  for (const [k, v] of Object.entries({
    ...testEnvValues(),
    SMTP_HOST: "smtp.ionos.fr",
    SMTP_USER: "devis@albatre-exemple.fr",
    SMTP_PASSWORD: PASSWORD,
    PROSPECTION_EMAIL_FROM: "Albâtre <devis@albatre-exemple.fr>",
    ...extra,
  })) {
    vi.stubEnv(k, v);
  }
  resetEnvCache();
}

beforeEach(() => {
  vi.unstubAllEnvs();
  stubSmtpEnv();
});

afterAll(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe("configuration de la boîte d'envoi", () => {
  it("branchée seulement avec hôte, identifiant et mot de passe", () => {
    expect(isSmtpConfigured({ SMTP_HOST: "smtp.ionos.fr", SMTP_USER: "a@b.fr", SMTP_PASSWORD: "x" })).toBe(true);
    expect(isSmtpConfigured({ SMTP_HOST: "smtp.ionos.fr", SMTP_USER: "a@b.fr", SMTP_PASSWORD: undefined })).toBe(false);
    expect(isSmtpConfigured({ SMTP_HOST: undefined, SMTP_USER: "a@b.fr", SMTP_PASSWORD: "x" })).toBe(false);
  });

  it("port 465 par défaut ; expéditeur par défaut = la boîte elle-même", () => {
    vi.stubEnv("PROSPECTION_EMAIL_FROM", "");
    resetEnvCache();
    const config = resolveSmtpConfig();
    expect(config).toMatchObject({ host: "smtp.ionos.fr", port: 465, user: "devis@albatre-exemple.fr", from: "devis@albatre-exemple.fr" });
  });

  it("refuse un mot de passe absent, une boîte illisible ou un expéditeur d'un autre domaine", () => {
    expect(() => resolveSmtpConfig({ password: "" })).toThrow(ProviderConfigError);
    expect(() => resolveSmtpConfig({ user: "pas-une-adresse" })).toThrow("adresse email complète");
    expect(() => resolveSmtpConfig({ from: "Albâtre <devis@autre-domaine.fr>" })).toThrow("même domaine");
  });

  it("465 : TLS d'emblée ; 587 : STARTTLS obligatoire ; délais bornés", () => {
    const base = { host: "smtp.ionos.fr", user: "a@b.fr", password: "x", from: "a@b.fr" };
    expect(smtpTransportOptions({ ...base, port: 465 })).toMatchObject({ secure: true, requireTLS: false, auth: { user: "a@b.fr", pass: "x" } });
    expect(smtpTransportOptions({ ...base, port: 587 })).toMatchObject({ secure: false, requireTLS: true });
    expect(smtpTransportOptions({ ...base, port: 465 }).socketTimeout).toBeLessThanOrEqual(30_000);
  });

  it("lit l'adresse d'un expéditeur « Nom <adresse> »", () => {
    expect(senderAddress("Albâtre <Devis@Albatre-Exemple.fr>")).toBe("devis@albatre-exemple.fr");
    expect(senderAddress("devis@albatre-exemple.fr")).toBe("devis@albatre-exemple.fr");
    expect(senderAddress("Albâtre")).toBeNull();
  });
});

describe("envoi", () => {
  it("production : expéditeur de la boîte, en-têtes de désinscription, Message-ID stable dérivé de la clé", async () => {
    const transport = fakeTransport();
    const provider = createSmtpEmailProvider({ transport, appEnv: "production" });
    const res = await provider.send(MESSAGE);
    expect(res.providerId).toBe("<serveur@exemple.fr>");
    expect(transport.sent).toHaveLength(1);
    const mail = transport.sent[0];
    expect(mail).toMatchObject({ from: "Albâtre <devis@albatre-exemple.fr>", to: MESSAGE.to, subject: MESSAGE.subject, text: "Bonjour," });
    expect(mail.headers).toEqual(MESSAGE.headers);
    expect(mail.messageId).toBe(stableMessageId(MESSAGE.idempotencyKey, "devis@albatre-exemple.fr"));
    expect(mail.messageId).toMatch(/^<[0-9a-f]{32}@albatre-exemple\.fr>$/);
    // Ni l'identifiant de la demande ni l'adresse du destinataire dans le Message-ID.
    expect(mail.messageId).not.toContain("prospection");
  });

  it("relance : même conversation (In-Reply-To et References), sans en-tête ajouté sinon", async () => {
    const transport = fakeTransport();
    const provider = createSmtpEmailProvider({ transport, appEnv: "production" });
    await provider.send({ ...MESSAGE, thread: { inReplyTo: "<b@albatre-exemple.fr>", references: ["<a@albatre-exemple.fr>", "<b@albatre-exemple.fr>"] } });
    expect(transport.sent[0]).toMatchObject({ inReplyTo: "<b@albatre-exemple.fr>", references: ["<a@albatre-exemple.fr>", "<b@albatre-exemple.fr>"] });
    await provider.send(MESSAGE);
    expect(transport.sent[1]).not.toHaveProperty("inReplyTo");
    expect(transport.sent[1]).not.toHaveProperty("references");
  });

  it("copie cachée au dirigeant : en production seulement", async () => {
    const transport = fakeTransport();
    await createSmtpEmailProvider({ transport, appEnv: "production" }).send({ ...MESSAGE, bcc: "dirigeant@exemple.fr" });
    expect(transport.sent[0]).toMatchObject({ to: MESSAGE.to, bcc: "dirigeant@exemple.fr" });
    stubSmtpEnv({ EMAIL_REDIRECT_TO: "essais@albatre-exemple.fr" });
    await createSmtpEmailProvider({ transport, appEnv: "staging" }).send({ ...MESSAGE, bcc: "dirigeant@exemple.fr" });
    expect(transport.sent[1]).not.toHaveProperty("bcc");
  });

  it("hors production : tout part vers EMAIL_REDIRECT_TO, objet marqué", async () => {
    stubSmtpEnv({ EMAIL_REDIRECT_TO: "essais@albatre-exemple.fr" });
    const transport = fakeTransport();
    await createSmtpEmailProvider({ transport }).send(MESSAGE);
    expect(transport.sent[0].to).toBe("essais@albatre-exemple.fr");
    expect(transport.sent[0].subject).toBe(`[test] ${MESSAGE.subject}`);
  });

  it("hors production sans redirection : refus, rien n'est remis au serveur", async () => {
    const transport = fakeTransport();
    await expect(createSmtpEmailProvider({ transport }).send(MESSAGE)).rejects.toThrow(ProviderConfigError);
    expect(transport.sent).toHaveLength(0);
  });

  it("sans boîte branchée : erreur de configuration, rien n'est remis au serveur", async () => {
    vi.stubEnv("SMTP_PASSWORD", "");
    resetEnvCache();
    const transport = fakeTransport();
    await expect(createSmtpEmailProvider({ transport, appEnv: "production" }).send(MESSAGE)).rejects.toThrow("SMTP_PASSWORD");
    expect(transport.sent).toHaveLength(0);
  });

  it("identifiants refusés : message clair, jamais le mot de passe", async () => {
    const err = Object.assign(new Error(`Invalid login: 535 Authentication credentials invalid for ${PASSWORD}`), { code: "EAUTH", responseCode: 535 });
    const provider = createSmtpEmailProvider({ transport: fakeTransport(err), appEnv: "production" });
    const failure = await provider.send(MESSAGE).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ProviderError);
    expect((failure as ProviderError).status).toBe(535);
    expect((failure as Error).message).toContain("mot de passe refusé");
    expect((failure as Error).message).not.toContain(PASSWORD);
  });

  it("limite horaire d'IONOS atteinte : erreur rejouable plus tard", async () => {
    const err = Object.assign(new Error("Message failed: 450 Mail send limit exceeded."), { code: "EMESSAGE", responseCode: 450 });
    const failure = await createSmtpEmailProvider({ transport: fakeTransport(err), appEnv: "production" })
      .send(MESSAGE)
      .catch((e: unknown) => e);
    expect((failure as Error).message).toContain("limite d'envoi horaire");
  });

  it("destinataire refusé par le serveur : échec, sans l'adresse en clair", async () => {
    const transport = fakeTransport({ messageId: "<x@y>", accepted: [], rejected: [MESSAGE.to] });
    const failure = await createSmtpEmailProvider({ transport, appEnv: "production" })
      .send(MESSAGE)
      .catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ProviderError);
    expect((failure as Error).message).not.toContain(MESSAGE.to);
  });

  it("mot de passe masqué dans toute erreur, même inattendue", async () => {
    const err = new Error(`connexion refusée (auth ${PASSWORD})`);
    const failure = await createSmtpEmailProvider({ transport: fakeTransport(err), appEnv: "production" })
      .send(MESSAGE)
      .catch((e: unknown) => e);
    expect((failure as Error).message).not.toContain(PASSWORD);
  });
});
