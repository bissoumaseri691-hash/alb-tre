import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  checkStructuredOutputSchema,
  normalizeEnumCase,
  STRUCTURED_OUTPUT_LIMITS,
  toStrictOutputSchema,
  zodToJsonSchema,
} from "./json-schema";

const Extraction = z.object({
  service: z.enum(["fin_de_bail", "canape"]).nullable().describe("Type de prestation"),
  surfaceM2: z.int().min(1).max(10_000).nullable(),
  niveau: z.enum(["leger", "standard", "tres_sale"]),
  photos: z.array(z.string()).max(5),
  confiance: z.number().min(0).max(1),
  nature: z.literal("demande"),
  date: z.iso.date().nullable(),
  details: z.object({ etage: z.int().nullable(), ascenseur: z.boolean().nullable() }),
});

describe("zodToJsonSchema", () => {
  it("convertit un z.object en JSON Schema sans $schema", () => {
    const json = zodToJsonSchema(Extraction);
    expect(json.type).toBe("object");
    expect(json).not.toHaveProperty("$schema");
    expect(json.required).toEqual(["service", "surfaceM2", "niveau", "photos", "confiance", "nature", "date", "details"]);
  });

  it("refuse un schéma dont la racine n'est pas un objet", () => {
    expect(() => zodToJsonSchema(z.array(z.string()))).toThrow(/objet/);
  });

  it("signale un schéma Zod non représentable", () => {
    expect(() => zodToJsonSchema(z.object({ quand: z.date() }))).toThrow(/non convertible/);
  });
});

describe("toStrictOutputSchema — contraintes des sorties structurées", () => {
  const strict = toStrictOutputSchema(zodToJsonSchema(Extraction));
  const props = strict.properties as Record<string, Record<string, unknown>>;

  it("impose additionalProperties: false sur chaque objet", () => {
    expect(strict.additionalProperties).toBe(false);
    expect(props.details.additionalProperties).toBe(false);
  });

  it("CONSERVE enum et const (la grammaire impose les valeurs autorisées)", () => {
    expect(props.niveau.enum).toEqual(["leger", "standard", "tres_sale"]);
    const serviceVariants = props.service.anyOf as Array<Record<string, unknown>>;
    expect(serviceVariants[0].enum).toEqual(["fin_de_bail", "canape"]);
    expect(serviceVariants[1]).toEqual({ type: "null" });
    expect(props.service.description).toBe("Type de prestation");
    expect(props.nature.const).toBe("demande");
  });

  it("déplace les bornes non prises en charge dans la description", () => {
    expect(props.confiance).not.toHaveProperty("minimum");
    expect(props.confiance).not.toHaveProperty("maximum");
    expect(props.confiance.description).toContain("minimum 0");
    expect(props.photos).not.toHaveProperty("maxItems");
    expect(props.photos.description).toContain("maxItems 5");
    const surface = (props.surfaceM2.anyOf as Array<Record<string, unknown>>)[0];
    expect(surface.type).toBe("integer");
    expect(surface).not.toHaveProperty("minimum");
  });

  it("conserve les formats pris en charge (date) et ignore les bornes automatiques de z.int()", () => {
    const date = (props.date.anyOf as Array<Record<string, unknown>>)[0];
    expect(date.format).toBe("date");
    const etage = ((props.details.properties as Record<string, Record<string, unknown>>).etage.anyOf as Array<
      Record<string, unknown>
    >)[0];
    expect(etage).toEqual({ type: "integer" });
  });

  it("refuse les dictionnaires libres (z.record)", () => {
    expect(() => toStrictOutputSchema(zodToJsonSchema(z.object({ libre: z.record(z.string(), z.number()) })))).toThrow(
      /z\.record/,
    );
  });

  it("refuse un champ sans type (z.unknown)", () => {
    expect(() => toStrictOutputSchema(zodToJsonSchema(z.object({ brut: z.unknown() })))).toThrow(/type indéterminé/);
  });

  it("n'altère pas le schéma d'origine", () => {
    const source = zodToJsonSchema(Extraction);
    const copy = structuredClone(source);
    toStrictOutputSchema(source);
    expect(source).toEqual(copy);
  });
});

describe("checkStructuredOutputSchema — limites documentées", () => {
  it("compte paramètres optionnels et unions", () => {
    const result = checkStructuredOutputSchema(toStrictOutputSchema(zodToJsonSchema(Extraction)));
    expect(result.optionalParams).toBe(0);
    // service, surfaceM2, date, etage, ascenseur : nullables (anyOf).
    expect(result.unionParams).toBe(5);
    expect(result.problems).toEqual([]);
  });

  it("signale un schéma au-delà des limites", () => {
    const many = Object.fromEntries(
      Array.from({ length: STRUCTURED_OUTPUT_LIMITS.optionalParams + 1 }, (_, i) => [`champ${i}`, z.string().optional()]),
    );
    const result = checkStructuredOutputSchema(toStrictOutputSchema(zodToJsonSchema(z.object(many))));
    expect(result.optionalParams).toBe(25);
    expect(result.problems).toHaveLength(1);
  });
});

describe("normalizeEnumCase — casse des valeurs enum non garantie par l'API", () => {
  const schema = zodToJsonSchema(Extraction);

  it("ramène une valeur à sa casse canonique quand une seule valeur correspond", () => {
    const normalized = normalizeEnumCase(
      { service: "Fin_de_bail", niveau: "Tres_sale", nature: "Demande", photos: [], details: { etage: 1 } },
      schema,
    ) as Record<string, unknown>;
    expect(normalized.service).toBe("fin_de_bail");
    expect(normalized.niveau).toBe("tres_sale");
    expect(normalized.nature).toBe("demande");
    expect(normalized.details).toEqual({ etage: 1 });
  });

  it("ne touche pas aux valeurs inconnues ni aux autres champs", () => {
    const input = { service: "piscine", niveau: "standard", photos: ["A.jpg"], extra: "Fin_de_bail" };
    expect(normalizeEnumCase(input, schema)).toEqual(input);
  });

  it("suit les références $ref / $defs", () => {
    const Niveau = z.enum(["leger", "standard"]);
    const json = z.toJSONSchema(z.object({ a: Niveau, b: Niveau }), { reused: "ref" }) as Record<string, unknown>;
    expect(normalizeEnumCase({ a: "LEGER", b: "Standard" }, json)).toEqual({ a: "leger", b: "standard" });
  });
});
