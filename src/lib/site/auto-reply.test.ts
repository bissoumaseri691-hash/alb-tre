import { describe, expect, it } from "vitest";
import { howItWorks } from "@/content/site";
import { SETTINGS_DEFAULTS } from "@/lib/settings";
import { clientAutoReplyActive, type SendingConfig } from "./auto-reply";

function agents(overrides: { simulationGlobale?: boolean; actif?: boolean; simulation?: boolean } = {}) {
  const a = structuredClone(SETTINGS_DEFAULTS.agents);
  a.simulationGlobale = overrides.simulationGlobale ?? false;
  a.agents.collecte = { ...a.agents.collecte, actif: overrides.actif ?? true, simulation: overrides.simulation ?? false };
  return a;
}

const email: SendingConfig = { resendApiKey: "re_x", emailFrom: "Albâtre <devis@exemple.fr>" };
const sms: SendingConfig = { brevoApiKey: "xkeysib-x", smsSender: "Albatre" };

describe("clientAutoReplyActive", () => {
  it("vrai quand un message part vraiment (email ou SMS)", () => {
    expect(clientAutoReplyActive(agents(), email)).toBe(true);
    expect(clientAutoReplyActive(agents(), sms)).toBe(true);
  });

  it("faux sans canal d'envoi complet (cas du démarrage : le dirigeant rappelle)", () => {
    expect(clientAutoReplyActive(agents(), {})).toBe(false);
    expect(clientAutoReplyActive(agents(), { resendApiKey: "re_x" })).toBe(false);
    expect(clientAutoReplyActive(agents(), { brevoApiKey: "xkeysib-x", smsSender: "  " })).toBe(false);
  });

  it("faux en simulation (générale ou de l'agent de collecte) ou agent arrêté", () => {
    expect(clientAutoReplyActive(agents({ simulationGlobale: true }), email)).toBe(false);
    expect(clientAutoReplyActive(agents({ simulation: true }), email)).toBe(false);
    expect(clientAutoReplyActive(agents({ actif: false }), email)).toBe(false);
  });

  it("les valeurs par défaut (simulation générale) ne promettent rien", () => {
    expect(clientAutoReplyActive(SETTINGS_DEFAULTS.agents, { ...email, ...sms })).toBe(false);
  });
});

describe("howItWorks", () => {
  it("sans envoi automatique : aucune promesse de message, un rappel par l'équipe", () => {
    const text = howItWorks(false).map((s) => `${s.title} ${s.text}`).join(" ");
    expect(text).not.toMatch(/assistant automatique/i);
    expect(text).toMatch(/rappelle/);
  });

  it("avec envoi automatique : la confirmation est annoncée, sans parler d'assistant", () => {
    expect(howItWorks(true)[1].text).toMatch(/Nous confirmons la réception/);
    expect(howItWorks(true)[1].text).not.toMatch(/assistant/i);
  });
});
