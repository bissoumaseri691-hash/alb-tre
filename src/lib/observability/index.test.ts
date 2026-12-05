import { afterEach, describe, expect, it, vi } from "vitest";
import { captureError, flushErrors } from "./index";
import { REDACTED } from "./scrub";

describe("captureError (branché sur le vrai SDK, sans DSN)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("n'initialise rien, ne lève pas et journalise une ligne masquée", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => captureError(new Error("échec pour a@b.fr"), { phone: "0612345678" })).not.toThrow();
    expect(spy).toHaveBeenCalledTimes(1);
    const args = spy.mock.calls[0] ?? [];
    expect(args[0]).toBe(`[erreur] Error: échec pour ${REDACTED.email}`);
    expect(JSON.stringify(args)).not.toContain("a@b.fr");
    expect(JSON.stringify(args)).not.toContain("0612345678");
  });

  it("flushErrors répond immédiatement sans client Sentry", async () => {
    await expect(flushErrors(10)).resolves.toBe(true);
  });
});
