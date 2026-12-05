import { describe, expect, it } from "vitest";
import { chooseChannel, isWithinSmsWindow, nextSmsWindowStart, wallClockIn, zonedWallTimeToInstant } from "./channel";

const PARIS = { smsStart: "08:30", smsEnd: "20:00", timezone: "Europe/Paris" };
const BOTH = { email: "marie@exemple.fr", phoneE164: "+33612345678" };
const MOBILE_ONLY = { email: null, phoneE164: "+33612345678" };
const EMAIL_ONLY = { email: "marie@exemple.fr", phoneE164: null };
const LANDLINE_ONLY = { email: null, phoneE164: "+33164000000" };

const at = (iso: string) => new Date(iso);

describe("heure locale et changements d'heure (Europe/Paris)", () => {
  it("convertit l'heure murale en instant, été comme hiver", () => {
    // Hiver : UTC+1 ; été : UTC+2.
    expect(zonedWallTimeToInstant({ year: 2026, month: 1, day: 15, hour: 8, minute: 30 }, "Europe/Paris").toISOString()).toBe(
      "2026-01-15T07:30:00.000Z",
    );
    expect(zonedWallTimeToInstant({ year: 2026, month: 7, day: 15, hour: 8, minute: 30 }, "Europe/Paris").toISOString()).toBe(
      "2026-07-15T06:30:00.000Z",
    );
  });

  it("lit l'heure murale", () => {
    expect(wallClockIn(at("2026-03-29T00:59:00Z"), "Europe/Paris")).toMatchObject({ day: 29, hour: 1, minute: 59 });
    expect(wallClockIn(at("2026-03-29T01:00:00Z"), "Europe/Paris")).toMatchObject({ day: 29, hour: 3, minute: 0 });
  });
});

describe("plage horaire des SMS", () => {
  it("ouverte entre 08:30 inclus et 20:00 exclu, heure de Paris", () => {
    // 9 novembre 2026 : heure d'hiver (UTC+1).
    expect(isWithinSmsWindow(at("2026-11-09T07:29:00Z"), PARIS)).toBe(false); // 08:29
    expect(isWithinSmsWindow(at("2026-11-09T07:30:00Z"), PARIS)).toBe(true); // 08:30
    expect(isWithinSmsWindow(at("2026-11-09T18:59:00Z"), PARIS)).toBe(true); // 19:59
    expect(isWithinSmsWindow(at("2026-11-09T19:00:00Z"), PARIS)).toBe(false); // 20:00
  });

  it("tient compte de l'heure d'été", () => {
    // 15 juillet : UTC+2 => 06:30Z = 08:30 à Paris.
    expect(isWithinSmsWindow(at("2026-07-15T06:29:00Z"), PARIS)).toBe(false);
    expect(isWithinSmsWindow(at("2026-07-15T06:30:00Z"), PARIS)).toBe(true);
    expect(isWithinSmsWindow(at("2026-07-15T17:59:00Z"), PARIS)).toBe(true);
    expect(isWithinSmsWindow(at("2026-07-15T18:00:00Z"), PARIS)).toBe(false);
  });

  it("gère une plage de nuit (début > fin) et une plage vide", () => {
    const night = { smsStart: "22:00", smsEnd: "06:00", timezone: "Europe/Paris" };
    expect(isWithinSmsWindow(at("2026-11-09T22:30:00Z"), night)).toBe(true); // 23:30
    expect(isWithinSmsWindow(at("2026-11-09T04:00:00Z"), night)).toBe(true); // 05:00
    expect(isWithinSmsWindow(at("2026-11-09T11:00:00Z"), night)).toBe(false);
    expect(isWithinSmsWindow(at("2026-11-09T11:00:00Z"), { ...night, smsEnd: "22:00" })).toBe(false);
  });

  it("utilise le fuseau fourni", () => {
    const tokyo = { ...PARIS, timezone: "Asia/Tokyo" }; // UTC+9, sans heure d'été
    expect(isWithinSmsWindow(at("2026-11-09T00:00:00Z"), tokyo)).toBe(true); // 09:00 à Tokyo
    expect(isWithinSmsWindow(at("2026-11-09T00:00:00Z"), PARIS)).toBe(false); // 01:00 à Paris
  });

  it("rejette une heure mal formée", () => {
    expect(() => isWithinSmsWindow(at("2026-11-09T10:00:00Z"), { ...PARIS, smsStart: "8h30" })).toThrow();
  });
});

describe("prochaine ouverture de la plage SMS", () => {
  it("le jour même si l'heure de début n'est pas passée", () => {
    expect(nextSmsWindowStart(at("2026-11-09T05:00:00Z"), PARIS).toISOString()).toBe("2026-11-09T07:30:00.000Z");
  });

  it("le lendemain après la fermeture", () => {
    expect(nextSmsWindowStart(at("2026-11-09T21:00:00Z"), PARIS).toISOString()).toBe("2026-11-10T07:30:00.000Z");
  });

  it("passage à l'heure d'été (nuit du 28 au 29 mars 2026)", () => {
    // 28 mars 23:00 à Paris (UTC+1) => prochaine ouverture le 29 à 08:30 heure d'été (UTC+2) = 06:30Z.
    expect(nextSmsWindowStart(at("2026-03-28T22:00:00Z"), PARIS).toISOString()).toBe("2026-03-29T06:30:00.000Z");
  });

  it("passage à l'heure d'hiver (nuit du 24 au 25 octobre 2026)", () => {
    // 24 octobre 22:00 à Paris (UTC+2) => le 25 à 08:30 heure d'hiver (UTC+1) = 07:30Z.
    expect(nextSmsWindowStart(at("2026-10-24T20:00:00Z"), PARIS).toISOString()).toBe("2026-10-25T07:30:00.000Z");
  });

  it("change de mois et d'année", () => {
    expect(nextSmsWindowStart(at("2026-12-31T22:00:00Z"), PARIS).toISOString()).toBe("2027-01-01T07:30:00.000Z");
  });
});

describe("chooseChannel", () => {
  const DAY = at("2026-11-09T10:00:00Z"); // 11:00 à Paris
  const NIGHT = at("2026-11-09T22:00:00Z"); // 23:00 à Paris

  it("canal préféré SMS en journée vers un mobile", () => {
    expect(chooseChannel(BOTH, { ...PARIS, preferred: "sms" }, DAY)).toEqual({ channel: "sms" });
  });

  it("canal préféré email s'il existe", () => {
    expect(chooseChannel(BOTH, { ...PARIS, preferred: "email" }, DAY)).toEqual({ channel: "email" });
    expect(chooseChannel(BOTH, { ...PARIS, preferred: "email" }, NIGHT)).toEqual({ channel: "email" });
  });

  it("hors plage SMS : email s'il existe", () => {
    expect(chooseChannel(BOTH, { ...PARIS, preferred: "sms" }, NIGHT)).toEqual({ channel: "email" });
  });

  it("hors plage SMS sans email : SMS différé à la prochaine ouverture", () => {
    expect(chooseChannel(MOBILE_ONLY, { ...PARIS, preferred: "sms" }, NIGHT)).toEqual({
      channel: "sms",
      notBefore: at("2026-11-10T07:30:00Z"),
    });
    expect(chooseChannel(MOBILE_ONLY, { ...PARIS, preferred: "email" }, NIGHT)).toEqual({
      channel: "sms",
      notBefore: at("2026-11-10T07:30:00Z"),
    });
  });

  it("préférence email sans email : SMS en journée", () => {
    expect(chooseChannel(MOBILE_ONLY, { ...PARIS, preferred: "email" }, DAY)).toEqual({ channel: "sms" });
  });

  it("préférence SMS sans mobile : email", () => {
    expect(chooseChannel(EMAIL_ONLY, { ...PARIS, preferred: "sms" }, DAY)).toEqual({ channel: "email" });
  });

  it("jamais de SMS vers un fixe", () => {
    expect(chooseChannel({ ...LANDLINE_ONLY, email: "a@exemple.fr" }, { ...PARIS, preferred: "sms" }, DAY)).toEqual({
      channel: "email",
    });
    expect(chooseChannel(LANDLINE_ONLY, { ...PARIS, preferred: "sms" }, DAY)).toBeNull();
  });

  it("null si ni email valide ni mobile", () => {
    expect(chooseChannel({ email: "pas-un-email", phoneE164: null }, { ...PARIS, preferred: "email" }, DAY)).toBeNull();
    expect(chooseChannel({}, { ...PARIS, preferred: "sms" }, DAY)).toBeNull();
  });

  it("SMS différé un jour de changement d'heure", () => {
    expect(chooseChannel(MOBILE_ONLY, { ...PARIS, preferred: "sms" }, at("2026-03-28T22:00:00Z"))).toEqual({
      channel: "sms",
      notBefore: at("2026-03-29T06:30:00Z"),
    });
  });
});
