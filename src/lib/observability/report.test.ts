import { describe, expect, it } from "vitest";
import { createErrorReporter, isNextControlFlowError, sanitizeError, type ErrorSink } from "./report";
import { REDACTED } from "./scrub";

function fakes(enabled: boolean) {
  const logged: unknown[][] = [];
  const captured: Array<{ error: Error; context: { extra: Record<string, unknown> } }> = [];
  const sink: ErrorSink = {
    isEnabled: () => enabled,
    captureException: (error, context) => {
      captured.push({ error, context });
      return "event-id";
    },
  };
  const logger = { error: (...args: unknown[]) => void logged.push(args) };
  return { sink, logger, logged, captured };
}

describe("sanitizeError", () => {
  it("renvoie une copie masquée sans modifier l'original", () => {
    const original = new TypeError("Échec d'envoi à jean@example.fr (06 12 34 56 78)");
    const safe = sanitizeError(original);
    expect(safe).not.toBe(original);
    expect(safe).toBeInstanceOf(Error);
    expect(safe.name).toBe("TypeError");
    expect(safe.message).toBe(`Échec d'envoi à ${REDACTED.email} (${REDACTED.phone})`);
    expect(safe.stack).toBeDefined();
    expect(safe.stack).not.toContain("jean@example.fr");
    expect(original.message).toContain("jean@example.fr");
  });

  it("conserve le digest de Next.js et masque la chaîne de causes", () => {
    const err = Object.assign(new Error("haut", { cause: new Error("bas a@b.fr") }), { digest: "123456" });
    const safe = sanitizeError(err) as Error & { digest?: string };
    expect(safe.digest).toBe("123456");
    expect((safe.cause as Error).message).toBe(`bas ${REDACTED.email}`);
  });

  it("limite la profondeur des causes (pas de boucle sur une cause circulaire)", () => {
    const a = new Error("a");
    const b = new Error("b", { cause: a });
    (a as Error & { cause?: unknown }).cause = b;
    let depth = 0;
    let current: unknown = sanitizeError(a);
    while (current instanceof Error) {
      depth++;
      current = current.cause;
    }
    expect(depth).toBeLessThanOrEqual(6);
  });

  it("transforme une valeur levée qui n'est pas une Error", () => {
    expect(sanitizeError("échec pour a@b.fr").message).toBe(`échec pour ${REDACTED.email}`);
    expect(sanitizeError({ code: 42, email: "a@b.fr" }).message).toBe(`{"code":42,"email":"${REDACTED.email}"}`);
    expect(sanitizeError(undefined).message).toBe("undefined");
    expect(sanitizeError("x").name).toBe("ValeurLevee");
  });
});

describe("isNextControlFlowError", () => {
  it("reconnaît redirect() et notFound()", () => {
    expect(isNextControlFlowError({ digest: "NEXT_REDIRECT;replace;/pipeline;307;" })).toBe(true);
    expect(isNextControlFlowError({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" })).toBe(true);
    expect(isNextControlFlowError({ digest: "DYNAMIC_SERVER_USAGE" })).toBe(true);
  });

  it("ignore les vraies erreurs", () => {
    expect(isNextControlFlowError(new Error("x"))).toBe(false);
    expect(isNextControlFlowError({ digest: "2938472" })).toBe(false);
    expect(isNextControlFlowError(null)).toBe(false);
    expect(isNextControlFlowError("NEXT_REDIRECT")).toBe(false);
  });
});

describe("createErrorReporter", () => {
  it("journalise une ligne masquée et transmet à Sentry quand il est actif", () => {
    const f = fakes(true);
    const captureError = createErrorReporter({ sink: f.sink, logger: f.logger });

    captureError(new Error("SMS refusé pour +33612345678"), {
      agent: "collecte",
      leadId: "L1",
      contact: { email: "a@b.fr", phone: "+33612345678" },
    });

    expect(f.logged).toHaveLength(1);
    const [line, details] = f.logged[0] as [string, Record<string, unknown>];
    expect(line).toBe(`[erreur] Error: SMS refusé pour ${REDACTED.phone}`);
    expect(details.contexte).toEqual({
      agent: "collecte",
      leadId: "L1",
      contact: { email: REDACTED.filtered, phone: REDACTED.filtered },
    });
    expect(JSON.stringify(f.logged)).not.toContain("612345678");
    expect(JSON.stringify(f.logged)).not.toContain("a@b.fr");

    expect(f.captured).toHaveLength(1);
    expect(f.captured[0].error.message).toBe(`SMS refusé pour ${REDACTED.phone}`);
    expect(f.captured[0].context.extra).toEqual(details.contexte);
  });

  it("écrit la chaîne de causes masquée et le code technique dans la ligne de journal", () => {
    const f = fakes(false);
    const driver = Object.assign(new Error("write CONNECTION_CLOSED db.example:6543"), { code: "CONNECTION_CLOSED" });
    const query = new Error("Failed query: select 1", { cause: driver });
    createErrorReporter({ sink: f.sink, logger: f.logger })(query);
    const details = f.logged[0]?.[1] as Record<string, unknown>;
    expect(details.causes).toEqual(["Error: write CONNECTION_CLOSED db.example:6543 (CONNECTION_CLOSED)"]);

    const g = fakes(false);
    createErrorReporter({ sink: g.sink, logger: g.logger })(new Error("sans cause", { cause: new Error("a@b.fr injoignable") }));
    expect(JSON.stringify(g.logged)).not.toContain("a@b.fr");

    const h = fakes(false);
    createErrorReporter({ sink: h.sink, logger: h.logger })(new Error("seule"));
    expect(h.logged[0]?.[1]).not.toHaveProperty("causes");
  });

  it("n'envoie rien à Sentry sans DSN (SDK inactif) mais journalise", () => {
    const f = fakes(false);
    createErrorReporter({ sink: f.sink, logger: f.logger })(new Error("boom"));
    expect(f.captured).toHaveLength(0);
    expect(f.logged).toHaveLength(1);
    expect(f.logged[0]?.[1]).not.toHaveProperty("contexte");
  });

  it("fonctionne sans SDK du tout", () => {
    const f = fakes(true);
    expect(() => createErrorReporter({ sink: null, logger: f.logger })(new Error("boom"))).not.toThrow();
    expect(f.logged).toHaveLength(1);
  });

  it("ignore les exceptions de contrôle de Next.js", () => {
    const f = fakes(true);
    createErrorReporter({ sink: f.sink, logger: f.logger })(
      Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/connexion;307;" }),
    );
    expect(f.logged).toHaveLength(0);
    expect(f.captured).toHaveLength(0);
  });

  it("ne lève jamais, même si le journal et le SDK échouent", () => {
    const captureError = createErrorReporter({
      sink: {
        isEnabled: () => true,
        captureException: () => {
          throw new Error("SDK en panne");
        },
      },
      logger: {
        error: () => {
          throw new Error("console en panne");
        },
      },
    });
    expect(() => captureError(new Error("boom"), { a: 1 })).not.toThrow();
  });

  it("ajoute le digest dans le journal quand il existe", () => {
    const f = fakes(false);
    createErrorReporter({ sink: f.sink, logger: f.logger })(Object.assign(new Error("x"), { digest: "998877" }));
    expect(f.logged[0]?.[1]).toMatchObject({ digest: "998877" });
  });
});
