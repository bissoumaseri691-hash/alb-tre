import { describe, expect, it } from "vitest";
import { monthBoundsInTimeZone, wallClockInTimeZone, zonedMidnightToUtc } from "./month";

const PARIS = "Europe/Paris";

describe("monthBoundsInTimeZone — mois civil dans un fuseau", () => {
  it("hiver à Paris (UTC+1) : le mois commence la veille à 23 h UTC", () => {
    const { start, end } = monthBoundsInTimeZone(new Date("2026-11-09T12:00:00Z"), PARIS);
    expect(start.toISOString()).toBe("2026-10-31T23:00:00.000Z");
    expect(end.toISOString()).toBe("2026-11-30T23:00:00.000Z");
  });

  it("été à Paris (UTC+2) : le mois commence la veille à 22 h UTC", () => {
    const { start, end } = monthBoundsInTimeZone(new Date("2026-07-15T08:00:00Z"), PARIS);
    expect(start.toISOString()).toBe("2026-06-30T22:00:00.000Z");
    expect(end.toISOString()).toBe("2026-07-31T22:00:00.000Z");
  });

  it("mois du passage à l'heure d'été (mars) et à l'heure d'hiver (octobre)", () => {
    const march = monthBoundsInTimeZone(new Date("2026-03-15T12:00:00Z"), PARIS);
    expect(march.start.toISOString()).toBe("2026-02-28T23:00:00.000Z");
    expect(march.end.toISOString()).toBe("2026-03-31T22:00:00.000Z");
    const october = monthBoundsInTimeZone(new Date("2026-10-15T12:00:00Z"), PARIS);
    expect(october.start.toISOString()).toBe("2026-09-30T22:00:00.000Z");
    expect(october.end.toISOString()).toBe("2026-10-31T23:00:00.000Z");
  });

  it("le 31 octobre à 23 h 30 UTC, il est déjà 0 h 30 le 1er novembre à Paris", () => {
    const { start } = monthBoundsInTimeZone(new Date("2026-10-31T23:30:00Z"), PARIS);
    expect(start.toISOString()).toBe("2026-10-31T23:00:00.000Z");
    // Une seconde avant minuit (heure de Paris) : encore octobre.
    const before = monthBoundsInTimeZone(new Date("2026-10-31T22:59:59Z"), PARIS);
    expect(before.start.toISOString()).toBe("2026-09-30T22:00:00.000Z");
  });

  it("décembre -> janvier de l'année suivante", () => {
    const { start, end } = monthBoundsInTimeZone(new Date("2026-12-20T12:00:00Z"), PARIS);
    expect(start.toISOString()).toBe("2026-11-30T23:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-31T23:00:00.000Z");
  });

  it("fonctionne avec d'autres fuseaux", () => {
    const utc = monthBoundsInTimeZone(new Date("2026-11-09T12:00:00Z"), "UTC");
    expect(utc.start.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    const ny = monthBoundsInTimeZone(new Date("2026-11-09T12:00:00Z"), "America/New_York");
    // Le 1er novembre 2026, New York est encore à UTC-4 (passage à l'heure d'hiver le même jour à 2 h).
    expect(ny.start.toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(ny.end.toISOString()).toBe("2026-12-01T05:00:00.000Z");
  });

  it("lève une erreur pour un fuseau inconnu", () => {
    expect(() => monthBoundsInTimeZone(new Date(), "Mars/Olympus")).toThrow(RangeError);
  });

  it("utilitaires : heure murale et minuit local", () => {
    expect(wallClockInTimeZone(new Date("2026-11-01T00:30:00Z"), PARIS)).toEqual({
      year: 2026,
      month: 11,
      day: 1,
      hour: 1,
      minute: 30,
      second: 0,
    });
    expect(zonedMidnightToUtc(2026, 3, 29, PARIS).toISOString()).toBe("2026-03-28T23:00:00.000Z");
    expect(zonedMidnightToUtc(2026, 3, 30, PARIS).toISOString()).toBe("2026-03-29T22:00:00.000Z");
  });
});
