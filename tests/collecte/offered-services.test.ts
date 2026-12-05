/**
 * Prestations proposées (réglage `collecte.prestationsProposees`) : aujourd'hui la société ne fait
 * que du lavage de vitres. L'agent 1 ne présente au modèle que ces prestations, et une demande
 * d'une autre prestation (même choisie dans un formulaire) est écartée « prestation non proposée ».
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { processLead } from "@/agents/collecte";
import { buildExtractionSystemPrompt } from "@/agents/collecte/prompt";
import type { IncomingLead } from "@/lib/crm";
import type { ServiceKey } from "@/lib/domain";
import { __resetEnvForTests } from "@/lib/env";
import { updateSetting } from "@/lib/settings";
import { ext } from "./cases";
import { COLLECTE_TEST_ENV, HARNESS_NOW, createCollecteHarness, ingest, loadLeadRow, type CollecteHarness } from "./harness";

const VITRES: ServiceKey[] = ["vitres", "vitres_professionnels", "vitres_copropriete"];
let h: CollecteHarness;

beforeEach(async () => {
  for (const [key, value] of Object.entries(COLLECTE_TEST_ENV)) vi.stubEnv(key, value);
  __resetEnvForTests();
  h = await createCollecteHarness();
  await updateSetting(h.db, "collecte", null, (c) => ({ ...c, prestationsProposees: VITRES }));
});

afterEach(async () => {
  await h.close();
  vi.unstubAllEnvs();
  __resetEnvForTests();
});

function siteRequest(ref: string, service: ServiceKey, quantity: number): IncomingLead {
  return {
    source: "site",
    sourceRef: ref,
    receivedAt: HARNESS_NOW,
    contact: {
      type: "particulier",
      firstName: "Lucie",
      lastName: "Essai",
      email: `${ref}@example.fr`,
      phone: "06 39 98 20 01",
      address: null,
      postcode: "77000",
      city: "Melun",
    },
    consent: { text: "J'accepte d'être recontacté", channel: "site_form", at: HARNESS_NOW },
    answers: {},
    known: { service, quantity },
    message: null,
  };
}

describe("prestations proposées", () => {
  it("le prompt ne présente au modèle que les prestations proposées (tout le catalogue par défaut)", () => {
    const vitres = buildExtractionSystemPrompt(VITRES);
    expect(vitres).toContain("- vitres :");
    expect(vitres).toContain("- vitres_copropriete :");
    expect(vitres).not.toContain("- canape :");
    expect(vitres).toContain("hors_catalogue");
    expect(buildExtractionSystemPrompt()).toContain("- canape :");
  });

  it("une demande de vitres est traitée normalement, avec le prompt limité aux vitres", async () => {
    h.llm.reply(JSON.stringify(ext({ typeClient: "particulier", service: "vitres", quantite: 8, resume: "Lavage de 8 fenêtres.", localisation: { codePostal: "77000", ville: "Melun" } })));
    const id = await ingest(h, siteRequest("site-vitres-1", "vitres", 8));
    await processLead(h.deps, id);
    const lead = await loadLeadRow(h.db, id);
    expect(lead.status).not.toBe("rejete");
    expect(lead.service).toBe("vitres");
    expect(h.llm.calls[0].system).toContain("- vitres :");
    expect(h.llm.calls[0].system).not.toContain("- canape :");
  });

  it("canapé choisi dans un formulaire alors que seules les vitres sont proposées : rejet « prestation non proposée »", async () => {
    h.llm.reply(JSON.stringify(ext({ typeClient: "particulier", service: "canape", quantite: 3, resume: "Canapé 3 places." })));
    const id = await ingest(h, siteRequest("site-canape-1", "canape", 3));
    await processLead(h.deps, id);
    const lead = await loadLeadRow(h.db, id);
    expect(lead.status).toBe("rejete");
    expect(lead.rejectionReason).toBe("hors_service");
  });
});
