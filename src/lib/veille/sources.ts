/**
 * Sources publiques officielles de la veille B2B (SPEC « Agent 5 »), API Opendatasoft de la DILA,
 * sans clé. Formats vérifiés le 5 décembre 2026 sur les API elles-mêmes :
 * - BODACC : https://bodacc-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/annonces-commerciales
 *   (champs `id`, `dateparution`, `familleavis`, `numerodepartement`, `ville`, `cp`, `registre`,
 *   `listepersonnes` et `listeetablissements` en JSON sous forme de texte) ;
 * - BOAMP : https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp
 *   (champs `idweb`, `objet`, `code_departement`, `dateparution`, `datelimitereponse`,
 *   `nomacheteur`, `nature_libelle`, `descripteur_libelle`, `url_avis`, `donnees` (codes CPV)).
 *
 * Toute réponse est validée (Zod) ; le texte des annonces est une DONNÉE, jamais une instruction.
 * Données minimales : des personnes morales seulement (aucune personne physique), jamais le nom
 * des dirigeants.
 */
import { z } from "zod";

export const BODACC_RECORDS_URL = "https://bodacc-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/annonces-commerciales/records";
export const BOAMP_RECORDS_URL = "https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp/records";
export const SOURCE_TIMEOUT_MS = 15_000;

export type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; headers?: { get(name: string): string | null } }>;

export class VeilleSourceError extends Error {
  constructor(source: string, message: string) {
    super(`${source} : ${message}`);
    this.name = "VeilleSourceError";
  }
}

const StringList = z.union([z.array(z.string()), z.string()]).nullish().transform((v) => (v == null ? [] : Array.isArray(v) ? v : [v]));

const RecordsSchema = <T extends z.ZodType>(item: T) => z.object({ total_count: z.number().optional(), results: z.array(item) });

async function getJson(fetchImpl: FetchLike, source: string, url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SOURCE_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { signal: controller.signal, headers: { accept: "application/json" } });
    if (!res.ok) throw new VeilleSourceError(source, `réponse HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    if (err instanceof VeilleSourceError) throw err;
    throw new VeilleSourceError(source, err instanceof Error && err.name === "AbortError" ? "délai dépassé" : "service injoignable");
  } finally {
    clearTimeout(timer);
  }
}

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Liste « 77 » (ou plusieurs) pour un filtre ODSQL ; seuls des codes de département sûrs passent. */
function departmentList(departments: readonly string[]): string {
  const safe = departments.filter((d) => /^(\d{2}|2A|2B|97\d)$/.test(d));
  if (safe.length === 0) throw new Error("Aucun département valide pour la veille.");
  return safe.map((d) => `"${d}"`).join(", ");
}

// ---------------------------------------------------------------------------
// BOAMP : marchés publics
// ---------------------------------------------------------------------------

const BoampRecordSchema = z.object({
  idweb: z.string().min(1),
  objet: z.string().nullish(),
  code_departement: StringList,
  dateparution: z.string().nullish(),
  datelimitereponse: z.string().nullish(),
  nomacheteur: z.string().nullish(),
  nature_libelle: z.string().nullish(),
  descripteur_libelle: StringList,
  type_marche: StringList,
  url_avis: z.string().nullish(),
  donnees: z.string().nullish(),
});
export type BoampRecord = z.infer<typeof BoampRecordSchema>;

/** Avis de marché parus depuis `since` dans les départements donnés (100 au plus). */
export async function fetchBoampNotices(fetchImpl: FetchLike, p: { since: Date; departments: readonly string[] }): Promise<BoampRecord[]> {
  const where = [`dateparution >= date'${isoDay(p.since)}'`, `nature_libelle = "Avis de marché"`, `(${p.departments.length ? departmentList(p.departments).split(", ").map((d) => `code_departement like ${d}`).join(" or ") : "false"})`].join(" and ");
  const params = new URLSearchParams({
    where,
    order_by: "dateparution desc",
    limit: "100",
    select: "idweb,objet,code_departement,dateparution,datelimitereponse,nomacheteur,nature_libelle,descripteur_libelle,type_marche,url_avis,donnees",
  });
  const json = await getJson(fetchImpl, "BOAMP", `${BOAMP_RECORDS_URL}?${params}`);
  const parsed = RecordsSchema(BoampRecordSchema).safeParse(json);
  if (!parsed.success) throw new VeilleSourceError("BOAMP", "réponse inattendue");
  return parsed.data.results;
}

// ---------------------------------------------------------------------------
// BODACC : créations et immatriculations
// ---------------------------------------------------------------------------

const BodaccRecordSchema = z.object({
  id: z.string().min(1),
  dateparution: z.string().nullish(),
  familleavis: z.string().nullish(),
  ville: z.string().nullish(),
  cp: z.string().nullish(),
  registre: StringList,
  listepersonnes: z.string().nullish(),
  listeetablissements: z.string().nullish(),
  url_complete: z.string().nullish(),
});
export type BodaccRecord = z.infer<typeof BodaccRecordSchema>;

/** Créations et immatriculations parues depuis `since` dans les départements donnés (100 au plus). */
export async function fetchBodaccCreations(fetchImpl: FetchLike, p: { since: Date; departments: readonly string[] }): Promise<BodaccRecord[]> {
  const where = [`dateparution >= date'${isoDay(p.since)}'`, `familleavis in ("creation", "immatriculation")`, `numerodepartement in (${departmentList(p.departments)})`].join(" and ");
  const params = new URLSearchParams({
    where,
    order_by: "dateparution desc",
    limit: "100",
    select: "id,dateparution,familleavis,ville,cp,registre,listepersonnes,listeetablissements,url_complete",
  });
  const json = await getJson(fetchImpl, "BODACC", `${BODACC_RECORDS_URL}?${params}`);
  const parsed = RecordsSchema(BodaccRecordSchema).safeParse(json);
  if (!parsed.success) throw new VeilleSourceError("BODACC", "réponse inattendue");
  return parsed.data.results;
}
