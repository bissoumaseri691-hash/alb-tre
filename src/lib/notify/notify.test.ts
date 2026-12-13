import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "@/db/testing";
import { settings, users } from "@/db/schema";
import { SETTINGS_DEFAULTS, getSetting, setSetting } from "@/lib/settings";
import { formatAmountEur, formatTelegramMessage, formatWhatsAppNotification, NOTIFICATION_KINDS, type InternalNotification } from "./format";
import { notifyOwners } from "./owners";
import { createFakeTelegramClient, createTelegramClient, TelegramError } from "./telegram";
import { createFakeWhatsAppClient } from "./whatsapp";

const APP_URL = "https://app.exemple.fr";
/** Numéro de téléphone français, avec ou sans séparateurs ni indicatif. */
const PHONE_RE = /(?:\+33\s?|0)[1-9](?:[\s.-]?\d{2}){4}/;

describe("formatTelegramMessage", () => {
  it("ne contient que le type, le prénom, le service, le montant et le lien", () => {
    const text = formatTelegramMessage(
      { kind: "lead_qualifie", firstName: "Marie Durand", service: "fin_de_bail", amountCents: 18_000, path: "/leads/abc" },
      APP_URL,
    );
    expect(text).toBe(
      ["Nouveau lead qualifié", "Prénom : Marie", "Service : Ménage fin de bail / état des lieux", "Montant : 180,00 €", "https://app.exemple.fr/leads/abc"].join(
        "\n",
      ),
    );
    expect(text).not.toContain("Durand");
  });

  it("préfixe « [SIMULATION] » en mode simulation", () => {
    const text = formatTelegramMessage({ kind: "validation_requise", path: "/a-valider" }, `${APP_URL}/`, { simulation: true });
    expect(text).toBe("[SIMULATION] Validation requise\nhttps://app.exemple.fr/a-valider");
  });

  it("a un libellé pour chaque type", () => {
    for (const kind of NOTIFICATION_KINDS) {
      expect(formatTelegramMessage({ kind, path: "/" }, APP_URL).split("\n")[0].length).toBeGreaterThan(3);
    }
  });

  it("n'affiche pas un service inconnu tel quel (texte libre possible)", () => {
    const text = formatTelegramMessage({ kind: "lead_a_completer", service: "appelez le 06 12 34 56 78", path: "/leads/x" }, APP_URL);
    expect(text).toContain("Service : Autre service");
    expect(text).not.toMatch(PHONE_RE);
  });

  it("aucune suite de chiffres ressemblant à un téléphone, même cachée dans le prénom", () => {
    const tricky = ["Marie 0612345678", "0612345678", "+33 6 12 34 56 78", "Marie06.12.34.56.78", "jean@exemple.fr", "Jean-0612345678"];
    for (const firstName of tricky) {
      const text = formatTelegramMessage({ kind: "lead_qualifie", firstName, service: "canape", amountCents: 9_900, path: "/leads/1" }, APP_URL);
      expect(text, firstName).not.toMatch(PHONE_RE);
      expect(text).not.toContain("@");
      expect(text).not.toMatch(/\d{6,}/);
    }
  });

  it("ignore à l'exécution tout champ non prévu (téléphone, adresse…)", () => {
    const withExtra = {
      kind: "lead_qualifie",
      firstName: "Marie",
      path: "/leads/1",
      phone: "+33612345678",
      address: "12 rue des Lilas, 77000 Melun",
      email: "marie@exemple.fr",
    } as unknown as InternalNotification;
    const text = formatTelegramMessage(withExtra, APP_URL);
    expect(text).not.toMatch(PHONE_RE);
    expect(text).not.toContain("Lilas");
    expect(text).not.toContain("@");
  });

  it("le type interdit de passer un téléphone ou une adresse", () => {
    const n: InternalNotification = {
      kind: "lead_qualifie",
      path: "/leads/1",
      // @ts-expect-error — aucun champ téléphone dans une notification interne
      phone: "+33612345678",
    };
    const m: InternalNotification = {
      kind: "lead_qualifie",
      path: "/leads/1",
      // @ts-expect-error — aucun champ adresse dans une notification interne
      address: "12 rue des Lilas",
    };
    expect(n.kind).toBe(m.kind);
  });

  it("refuse un lien qui sort du tableau de bord", () => {
    expect(() => formatTelegramMessage({ kind: "lead_qualifie", path: "https://pirate.example" }, APP_URL)).toThrow();
    expect(() => formatTelegramMessage({ kind: "lead_qualifie", path: "//pirate.example" }, APP_URL)).toThrow();
    expect(() => formatTelegramMessage({ kind: "lead_qualifie", path: "/x y" }, APP_URL)).toThrow();
  });

  it("formate les montants en euros, en calcul entier", () => {
    expect(formatAmountEur(0)).toBe("0,00 €");
    expect(formatAmountEur(5)).toBe("0,05 €");
    expect(formatAmountEur(123_456)).toBe("1 234,56 €");
    // Montant négatif : le signe une seule fois, devant.
    expect(formatAmountEur(-1250)).toBe("-12,50\u00a0€");
    expect(formatAmountEur(-50)).toBe("-0,50\u00a0€");
  });
});

describe("client Telegram (Bot API sendMessage)", () => {
  function fakeFetch(status: number, body: unknown) {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fn = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;
    return Object.assign(fn, { calls });
  }

  it("envoie du texte brut, sans aperçu de lien ni parse_mode", async () => {
    const fetch = fakeFetch(200, { ok: true, result: {} });
    await createTelegramClient({ token: "123456:ABC-secret", fetch }).sendMessage("987654321", "Bonjour\nhttps://app.exemple.fr/x");
    expect(fetch.calls[0].url).toBe("https://api.telegram.org/bot123456:ABC-secret/sendMessage");
    expect(fetch.calls[0].init.method).toBe("POST");
    const body = JSON.parse(String(fetch.calls[0].init.body));
    expect(body).toEqual({
      chat_id: "987654321",
      text: "Bonjour\nhttps://app.exemple.fr/x",
      link_preview_options: { is_disabled: true },
    });
    expect(body).not.toHaveProperty("parse_mode");
  });

  it("tronque au-delà de 4096 caractères", async () => {
    const fetch = fakeFetch(200, { ok: true, result: {} });
    await createTelegramClient({ token: "1:a", fetch }).sendMessage("1", "x".repeat(5000));
    expect(JSON.parse(String(fetch.calls[0].init.body)).text).toHaveLength(4096);
  });

  it("erreur de l'API : TelegramError sans le jeton", async () => {
    const fetch = fakeFetch(403, { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" });
    const err = await createTelegramClient({ token: "123456:ABC-secret", fetch })
      .sendMessage("1", "x")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TelegramError);
    expect((err as TelegramError).message).toContain("403");
    expect((err as TelegramError).message).not.toContain("ABC-secret");
  });

  it("échec réseau : message générique, sans URL ni jeton", async () => {
    const failing = (async () => {
      throw new TypeError("fetch failed https://api.telegram.org/bot123456:ABC-secret/sendMessage");
    }) as typeof fetch;
    const err = await createTelegramClient({ token: "123456:ABC-secret", fetch: failing })
      .sendMessage("1", "x")
      .catch((e: unknown) => e);
    expect((err as Error).message).not.toContain("ABC-secret");
    expect((err as Error).message).toContain("échec réseau");
  });

  it("sans jeton ou avec un identifiant invalide : erreur claire, aucun appel", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    const { __resetEnvForTests } = await import("@/lib/env");
    __resetEnvForTests();
    const fetch = fakeFetch(200, { ok: true });
    await expect(createTelegramClient({ fetch }).sendMessage("1", "x")).rejects.toThrow(/TELEGRAM_BOT_TOKEN/);
    await expect(createTelegramClient({ token: "1:a", fetch }).sendMessage("pas un id", "x")).rejects.toThrow(/invalide/);
    expect(fetch.calls).toHaveLength(0);
    vi.unstubAllEnvs();
    __resetEnvForTests();
  });
});

describe("formatWhatsAppNotification", () => {
  it("titre en {{1}}, détail sur une ligne en {{2}}, chemin du CRM pour le bouton", () => {
    const wa = formatWhatsAppNotification({ kind: "devis_a_valider", firstName: "Marie Durand", service: "fin_de_bail", amountCents: 17_050, path: "/devis/abc" });
    expect(wa).toEqual({
      bodyParams: ["Pré-devis à valider", "Marie, Ménage fin de bail / état des lieux, 170,50\u00a0€"],
      urlSuffix: "devis/abc",
    });
  });

  it("préfixe [SIMULATION], détail par défaut, chemin racine et requête", () => {
    expect(formatWhatsAppNotification({ kind: "validation_requise", count: 3, path: "/a-valider" }, { simulation: true }).bodyParams).toEqual([
      "[SIMULATION] Validation requise",
      "nombre : 3",
    ]);
    expect(formatWhatsAppNotification({ kind: "erreur_agent", path: "/" })).toEqual({ bodyParams: ["Erreur d'un agent", "voir le CRM"], urlSuffix: "accueil" });
    expect(formatWhatsAppNotification({ kind: "avis_sans_lien", path: "/reglages?onglet=societe" }).urlSuffix).toBe("reglages?onglet=societe");
  });

  it("rapport publicitaire : des chiffres seulement, sur une ligne", () => {
    const [, detail] = formatWhatsAppNotification({
      kind: "pub_rapport",
      pub: { depenseCents: 1_230, leads: 3, qualifies: 2, signes: 0, coutParSigneCents: null },
      path: "/publicite",
    }).bodyParams;
    expect(detail).toBe("dépense 12,30\u00a0€, leads 3, qualifiés 2, signés 0, coût par signé sur 30 jours : pas encore de signature");
    expect(detail).not.toMatch(/[\r\n\t]/);
  });

  it("jamais de téléphone ni d'email, même cachés dans le prénom ; chemin absolu refusé", () => {
    for (const firstName of ["Marie 0612345678", "+33 6 12 34 56 78", "jean@exemple.fr"]) {
      const text = formatWhatsAppNotification({ kind: "lead_qualifie", firstName, service: "canape", path: "/leads/1" }).bodyParams.join(" ");
      expect(text, firstName).not.toMatch(PHONE_RE);
      expect(text).not.toContain("@");
    }
    expect(() => formatWhatsAppNotification({ kind: "lead_qualifie", path: "https://pirate.example" })).toThrow();
  });
});

describe("notifyOwners", () => {
  let t: TestDb;
  const N: InternalNotification = { kind: "lead_qualifie", firstName: "Marie", service: "canape", amountCents: 9_900, path: "/leads/1" };

  beforeAll(async () => {
    t = await createTestDb();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await t.db.delete(settings);
    await t.db.delete(users);
    await t.db.insert(users).values([
      { id: "11111111-1111-4111-8111-111111111111", email: "dirigeant@exemple.fr", role: "proprietaire", telegramChatId: "1001" },
      { id: "22222222-2222-4222-8222-222222222222", email: "associe@exemple.fr", role: "proprietaire", telegramChatId: "1002" },
      { id: "33333333-3333-4333-8333-333333333333", email: "ancien@exemple.fr", role: "proprietaire", telegramChatId: "1003", active: false },
      { id: "44444444-4444-4444-8444-444444444444", email: "sans-telegram@exemple.fr", role: "proprietaire" },
      { id: "55555555-5555-4555-8555-555555555555", email: "employe@exemple.fr", role: "employe", telegramChatId: "1005" },
    ]);
  });

  it("envoie aux seuls propriétaires actifs ayant un identifiant Telegram", async () => {
    const telegram = createFakeTelegramClient();
    const res = await notifyOwners({ db: t.db, telegram, appUrl: APP_URL }, N);
    expect(res).toEqual({ sent: 2, failed: 0 });
    expect(telegram.sent.map((s) => s.chatId).sort()).toEqual(["1001", "1002"]);
  });

  it("préfixe [SIMULATION] quand la simulation globale est active (valeur par défaut)", async () => {
    const telegram = createFakeTelegramClient();
    await notifyOwners({ db: t.db, telegram, appUrl: APP_URL }, N);
    expect(telegram.sent[0].text.startsWith("[SIMULATION] Nouveau lead qualifié")).toBe(true);

    const agents = await getSetting(t.db, "agents");
    await setSetting(t.db, "agents", { ...agents, simulationGlobale: false }, null);
    const real = createFakeTelegramClient();
    await notifyOwners({ db: t.db, telegram: real, appUrl: APP_URL }, N);
    expect(real.sent[0].text.startsWith("Nouveau lead qualifié")).toBe(true);
  });

  it("n'envoie rien si les notifications Telegram sont désactivées", async () => {
    await setSetting(t.db, "notifications", { ...SETTINGS_DEFAULTS.notifications, telegramActif: false, emailRecapActif: true }, null);
    const telegram = createFakeTelegramClient();
    expect(await notifyOwners({ db: t.db, telegram, appUrl: APP_URL }, N)).toEqual({ sent: 0, failed: 0 });
    expect(telegram.sent).toHaveLength(0);
  });

  it("un échec Telegram ne bloque pas : journalisé et compté", async () => {
    const telegram = createFakeTelegramClient();
    telegram.failFor.add("1001");
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const reported: Array<Record<string, unknown>> = [];
    const res = await notifyOwners(
      { db: t.db, telegram, appUrl: APP_URL, reportError: (_err, ctx) => reported.push(ctx) },
      N,
    );
    expect(res).toEqual({ sent: 1, failed: 1 });
    expect(spy).toHaveBeenCalled();
    expect(reported).toEqual([{ source: "notify", userId: "11111111-1111-4111-8111-111111111111", kind: "lead_qualifie", canal: "telegram" }]);
    spy.mockRestore();
  });

  it("un rapporteur d'erreurs défaillant ne lève pas non plus", async () => {
    const telegram = createFakeTelegramClient();
    telegram.failFor.add("1001");
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await notifyOwners(
      {
        db: t.db,
        telegram,
        appUrl: APP_URL,
        reportError: () => {
          throw new Error("Sentry indisponible");
        },
      },
      N,
    );
    expect(res).toEqual({ sent: 1, failed: 1 });
    spy.mockRestore();
  });

  it("une notification invalide ne lève pas", async () => {
    const telegram = createFakeTelegramClient();
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await notifyOwners({ db: t.db, telegram, appUrl: APP_URL }, { kind: "lead_qualifie", path: "https://pirate.example" });
    expect(res.sent).toBe(0);
    expect(telegram.sent).toHaveLength(0);
    spy.mockRestore();
  });
  describe("par WhatsApp", () => {
    const OWNER = "11111111-1111-4111-8111-111111111111";
    beforeEach(async () => {
      await t.db.update(users).set({ phone: "+33612345678" }).where(eq(users.id, OWNER));
      await setSetting(t.db, "notifications", { ...SETTINGS_DEFAULTS.notifications, whatsappModeleNotification: "alerte_equipe" }, null);
    });

    it("WhatsApp d'abord pour qui a un numéro, Telegram pour les autres, jamais les deux", async () => {
      const telegram = createFakeTelegramClient();
      const whatsapp = createFakeWhatsAppClient();
      const res = await notifyOwners({ db: t.db, telegram, whatsapp, appUrl: APP_URL }, N);
      expect(res).toEqual({ sent: 2, failed: 0 });
      expect(whatsapp.sent).toEqual([
        {
          to: "33612345678",
          template: "alerte_equipe",
          language: "fr",
          ...formatWhatsAppNotification(N, { simulation: true }),
        },
      ]);
      expect(whatsapp.sent[0].bodyParams[0]).toBe("[SIMULATION] Nouveau lead qualifié");
      expect(whatsapp.sent[0].urlSuffix).toBe("leads/1");
      expect(telegram.sent.map((m) => m.chatId)).toEqual(["1002"]);
    });

    it("échec WhatsApp : Telegram en secours ; sans Telegram : compté en échec", async () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const telegram = createFakeTelegramClient();
      const whatsapp = createFakeWhatsAppClient();
      whatsapp.failNext = 1;
      expect(await notifyOwners({ db: t.db, telegram, whatsapp, appUrl: APP_URL }, N)).toEqual({ sent: 2, failed: 0 });
      expect(telegram.sent.map((m) => m.chatId).sort()).toEqual(["1001", "1002"]);

      await setSetting(t.db, "notifications", { ...SETTINGS_DEFAULTS.notifications, telegramActif: false, whatsappModeleNotification: "alerte_equipe" }, null);
      const quiet = createFakeTelegramClient();
      whatsapp.failNext = 1;
      expect(await notifyOwners({ db: t.db, telegram: quiet, whatsapp, appUrl: APP_URL }, N)).toEqual({ sent: 0, failed: 1 });
      expect(quiet.sent).toHaveLength(0);
      spy.mockRestore();
    });

    it("Telegram coupé : WhatsApp seul", async () => {
      await setSetting(t.db, "notifications", { ...SETTINGS_DEFAULTS.notifications, telegramActif: false, whatsappModeleNotification: "alerte_equipe" }, null);
      const telegram = createFakeTelegramClient();
      const whatsapp = createFakeWhatsAppClient();
      expect(await notifyOwners({ db: t.db, telegram, whatsapp, appUrl: APP_URL }, N)).toEqual({ sent: 1, failed: 0 });
      expect(telegram.sent).toHaveLength(0);
    });

    it("modèle vide ou WhatsApp non configuré : Telegram seulement", async () => {
      for (const [template, configured] of [["", true], ["alerte_equipe", false]] as const) {
        await setSetting(t.db, "notifications", { ...SETTINGS_DEFAULTS.notifications, whatsappModeleNotification: template }, null);
        const telegram = createFakeTelegramClient();
        const whatsapp = createFakeWhatsAppClient(configured);
        expect(await notifyOwners({ db: t.db, telegram, whatsapp, appUrl: APP_URL }, N)).toEqual({ sent: 2, failed: 0 });
        expect(whatsapp.sent).toHaveLength(0);
      }
    });

    it("jamais aux employés ni aux comptes inactifs", async () => {
      await t.db.update(users).set({ phone: "+33611111111" }).where(eq(users.email, "employe@exemple.fr"));
      await t.db.update(users).set({ phone: "+33622222222" }).where(eq(users.email, "ancien@exemple.fr"));
      const whatsapp = createFakeWhatsAppClient();
      await notifyOwners({ db: t.db, telegram: createFakeTelegramClient(), whatsapp, appUrl: APP_URL }, N);
      expect(whatsapp.sent.map((m) => m.to)).toEqual(["33612345678"]);
    });
  });
});
