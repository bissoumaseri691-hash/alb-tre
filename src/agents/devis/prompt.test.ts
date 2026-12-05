import { describe, expect, it } from "vitest";
import { checkStructuredOutputSchema, zodToJsonSchema } from "@/lib/ai";
import { REDACTION_SYSTEM_PROMPT, redactionSchema } from "./prompt";

describe("schéma de rédaction du pré-devis", () => {
  it("reste sous les limites des sorties structurées et n'a ni prix ni action", () => {
    const json = zodToJsonSchema(redactionSchema(new Set([7560])));
    expect(checkStructuredOutputSchema(json).problems).toEqual([]);
    expect(Object.keys((json as { properties: Record<string, unknown> }).properties).sort()).toEqual(["descriptif", "message"]);
  });

  it("le prompt interdit d'inventer un montant et tout montant en cas de visite", () => {
    expect(REDACTION_SYSTEM_PROMPT).toContain("n'invente aucun montant");
    expect(REDACTION_SYSTEM_PROMPT).toContain("n'écris AUCUN montant");
    expect(REDACTION_SYSTEM_PROMPT).toContain("Ne promets ni date");
  });

  it("rejette un texte trop court ou un montant étranger, accepte un texte conforme", () => {
    const schema = redactionSchema(new Set([7560]));
    expect(schema.safeParse({ descriptif: "court", message: "court" }).success).toBe(false);
    expect(schema.safeParse({ descriptif: "Lavage de 6 fenêtres des deux côtés.", message: "Le total est de 70,00 € TTC, à bientôt." }).success).toBe(false);
    expect(schema.safeParse({ descriptif: "Lavage de 6 fenêtres des deux côtés.", message: "Le total est de 75,60 € TTC, à bientôt." }).success).toBe(true);
  });
});
