import { z } from "zod";

/**
 * Schémas JSON pour les sorties structurées.
 *
 * 1. `zodToJsonSchema` : schéma Zod -> JSON Schema (z.toJSONSchema de Zod 4), côté « entrée »
 *    du schéma, car la sortie du modèle est précisément ce que Zod va valider.
 * 2. `toStrictOutputSchema` : adapte ce JSON Schema aux limites des sorties structurées
 *    de l'API Claude (vérifiées sur platform.claude.com, structured-outputs) :
 *    - `additionalProperties: false` obligatoire sur chaque objet ;
 *    - non pris en charge : minimum/maximum/multipleOf, minLength/maxLength, minItems > 1,
 *      maxItems, formats de chaîne hors liste… -> déplacés dans `description` (Zod revalide
 *      de toute façon côté serveur) ;
 *    - conservés : type, properties, required, items, enum, const, anyOf, allOf, $ref/$defs,
 *      formats pris en charge, minItems 0 ou 1.
 *    Contrairement à l'utilitaire du SDK, `enum` et `const` sont CONSERVÉS : la grammaire
 *    impose alors réellement les valeurs autorisées (service, segment…).
 */

export type JsonSchema = Record<string, unknown>;

/** Limites documentées par l'API (cumulées sur tous les schémas stricts d'une requête). */
export const STRUCTURED_OUTPUT_LIMITS = { optionalParams: 24, unionParams: 16 } as const;

const SUPPORTED_STRING_FORMATS = new Set([
  "date-time",
  "time",
  "date",
  "duration",
  "email",
  "hostname",
  "uri",
  "ipv4",
  "ipv6",
  "uuid",
]);

/** Bornes ajoutées automatiquement par Zod pour `z.int()` : sans intérêt pour le modèle. */
const SAFE_INT_BOUNDS = new Set([Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasType(node: Record<string, unknown>, type: string): boolean {
  const t = node.type;
  return t === type || (Array.isArray(t) && t.includes(type));
}

/** Convertit un schéma Zod (objet) en JSON Schema neutre (sans `$schema`). */
export function zodToJsonSchema(schema: z.ZodType): JsonSchema {
  let json: JsonSchema;
  try {
    json = z.toJSONSchema(schema, { io: "input" }) as JsonSchema;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Schéma Zod non convertible en JSON Schema : ${detail}`);
  }
  const { $schema: _ignored, ...rest } = json;
  void _ignored;
  if (!hasType(rest, "object")) {
    throw new Error("Le schéma de sortie IA doit être un objet (z.object) à la racine.");
  }
  return rest;
}

function describeLeftovers(leftovers: Record<string, unknown>): string | null {
  const entries = Object.entries(leftovers).filter(([key, value]) => {
    if ((key === "minimum" || key === "maximum") && typeof value === "number" && SAFE_INT_BOUNDS.has(value)) {
      return false;
    }
    return !(key === "$id" || key === "$comment" || key === "propertyNames");
  });
  if (entries.length === 0) return null;
  return `Contraintes : ${entries.map(([k, v]) => `${k} ${JSON.stringify(v)}`).join(", ")}`;
}

function strictNode(input: unknown, path: string): unknown {
  if (!isPlainObject(input)) return input;
  const src: Record<string, unknown> = { ...input };
  const out: Record<string, unknown> = {};
  const take = (key: string): unknown => {
    const value = src[key];
    delete src[key];
    return value;
  };

  take("$schema");

  for (const defsKey of ["$defs", "definitions"] as const) {
    const defs = take(defsKey);
    if (isPlainObject(defs)) {
      out[defsKey] = Object.fromEntries(
        Object.entries(defs).map(([name, def]) => [name, strictNode(def, `${path}.${defsKey}.${name}`)]),
      );
    }
  }

  const ref = take("$ref");
  if (typeof ref === "string") {
    out.$ref = ref;
    const description = take("description");
    if (typeof description === "string") out.description = description;
    return out;
  }

  const anyOf = take("anyOf");
  const oneOf = take("oneOf");
  const allOf = take("allOf");
  const union = Array.isArray(anyOf) ? anyOf : Array.isArray(oneOf) ? oneOf : null;
  if (union) out.anyOf = union.map((v, i) => strictNode(v, `${path}.anyOf[${i}]`));
  if (Array.isArray(allOf)) out.allOf = allOf.map((v, i) => strictNode(v, `${path}.allOf[${i}]`));

  const type = take("type");
  if (type !== undefined) out.type = type;

  for (const key of ["title", "description"] as const) {
    const value = take(key);
    if (typeof value === "string") out[key] = value;
  }
  if ("enum" in src) out.enum = take("enum");
  if ("const" in src) out.const = take("const");

  if (out.type === undefined && !out.anyOf && !out.allOf && !("enum" in out) && !("const" in out)) {
    throw new Error(
      `Schéma de sortie IA (${path}) : type indéterminé (z.any / z.unknown ?) ; les sorties structurées exigent un type explicite.`,
    );
  }

  if (hasType(out, "object")) {
    const properties = take("properties");
    const additional = take("additionalProperties");
    if (isPlainObject(additional) && Object.keys(additional).length > 0 && !isPlainObject(properties)) {
      throw new Error(
        `Schéma de sortie IA (${path}) : les dictionnaires libres (z.record) ne sont pas compatibles avec les sorties structurées ; utiliser un z.object aux clés explicites.`,
      );
    }
    out.properties = isPlainObject(properties)
      ? Object.fromEntries(
          Object.entries(properties).map(([name, prop]) => [name, strictNode(prop, `${path}.${name}`)]),
        )
      : {};
    out.additionalProperties = false;
    const required = take("required");
    if (Array.isArray(required)) out.required = required;
  }

  if (hasType(out, "array")) {
    const items = take("items");
    if (items !== undefined) out.items = strictNode(items, `${path}[]`);
    const minItems = src.minItems;
    if (minItems === 0 || minItems === 1) out.minItems = take("minItems");
  }

  if (hasType(out, "string")) {
    const format = src.format;
    if (typeof format === "string" && SUPPORTED_STRING_FORMATS.has(format)) out.format = take("format");
  }

  const note = describeLeftovers(src);
  if (note) out.description = typeof out.description === "string" ? `${out.description}\n\n${note}` : note;
  return out;
}

/** Adapte un JSON Schema aux contraintes des sorties structurées de l'API Claude. */
export function toStrictOutputSchema(schema: JsonSchema): JsonSchema {
  const result = strictNode(structuredClone(schema), "racine");
  if (!isPlainObject(result) || !hasType(result, "object")) {
    throw new Error("Le schéma de sortie IA doit être un objet à la racine.");
  }
  return result;
}

function resolveRef(ref: string, root: JsonSchema): unknown {
  const match = /^#\/(\$defs|definitions)\/(.+)$/.exec(ref);
  if (!match) return undefined;
  const defs = root[match[1]];
  return isPlainObject(defs) ? defs[match[2].replaceAll("~1", "/").replaceAll("~0", "~")] : undefined;
}

function canonicalCase(value: string, allowed: unknown[]): string {
  if (allowed.includes(value)) return value;
  const lower = value.toLowerCase();
  const matches = allowed.filter((a): a is string => typeof a === "string" && a.toLowerCase() === lower);
  // Une seule correspondance possible : sinon on laisse Zod signaler l'erreur.
  return matches.length === 1 ? matches[0] : value;
}

function normalizeNode(value: unknown, node: unknown, root: JsonSchema, depth: number): unknown {
  if (!isPlainObject(node) || depth > 32) return value;
  if (typeof node.$ref === "string") return normalizeNode(value, resolveRef(node.$ref, root), root, depth + 1);

  let current = value;
  for (const key of ["anyOf", "oneOf", "allOf"] as const) {
    const variants = node[key];
    if (Array.isArray(variants)) {
      for (const variant of variants) current = normalizeNode(current, variant, root, depth + 1);
    }
  }
  if (typeof current === "string") {
    if (Array.isArray(node.enum)) current = canonicalCase(current, node.enum);
    if ("const" in node) current = canonicalCase(current as string, [node.const]);
    return current;
  }
  if (Array.isArray(current) && node.items !== undefined) {
    return current.map((item) => normalizeNode(item, node.items, root, depth + 1));
  }
  if (isPlainObject(current) && isPlainObject(node.properties)) {
    const properties = node.properties;
    return Object.fromEntries(
      Object.entries(current).map(([key, v]) => [
        key,
        Object.hasOwn(properties, key) ? normalizeNode(v, properties[key], root, depth + 1) : v,
      ]),
    );
  }
  return current;
}

/**
 * Les sorties structurées ne garantissent pas la casse des valeurs `enum` / `const`
 * (documentation Claude : comparer sans tenir compte de la casse). On ramène donc une
 * valeur à sa forme canonique quand une seule valeur autorisée correspond, AVANT la
 * validation Zod. Les autres valeurs ne sont jamais modifiées.
 */
export function normalizeEnumCase(value: unknown, schema: JsonSchema): unknown {
  return normalizeNode(value, schema, schema, 0);
}

export type SchemaComplexity = { optionalParams: number; unionParams: number; problems: string[] };

/**
 * Compte les paramètres optionnels et les unions (anyOf / tableaux de types) d'un schéma,
 * comparés aux limites documentées de l'API. Utile dans les tests des agents.
 */
export function checkStructuredOutputSchema(schema: JsonSchema): SchemaComplexity {
  let optionalParams = 0;
  let unionParams = 0;
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (!isPlainObject(node)) return;
    if (Array.isArray(node.anyOf) || Array.isArray(node.oneOf) || (Array.isArray(node.type) && node.type.length > 1)) {
      unionParams += 1;
    }
    if (isPlainObject(node.properties)) {
      const required = new Set(Array.isArray(node.required) ? node.required : []);
      for (const name of Object.keys(node.properties)) if (!required.has(name)) optionalParams += 1;
    }
    for (const value of Object.values(node)) if (typeof value === "object" && value !== null) visit(value);
  };
  visit(schema);

  const problems: string[] = [];
  if (optionalParams > STRUCTURED_OUTPUT_LIMITS.optionalParams) {
    problems.push(
      `${optionalParams} paramètres optionnels (limite ${STRUCTURED_OUTPUT_LIMITS.optionalParams}) : rendre des champs obligatoires et nullables.`,
    );
  }
  if (unionParams > STRUCTURED_OUTPUT_LIMITS.unionParams) {
    problems.push(`${unionParams} paramètres à types multiples (limite ${STRUCTURED_OUTPUT_LIMITS.unionParams}).`);
  }
  return { optionalParams, unionParams, problems };
}
