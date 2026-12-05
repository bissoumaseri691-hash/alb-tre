/**
 * Registre national d'immatriculation des copropriétés (Anah, data.gouv.fr, Licence ouverte) :
 * syndics PROFESSIONNELS qui gèrent des copropriétés dans la zone — les prospects naturels du
 * lavage des vitres des parties communes. Vérifié le 5 décembre 2026 :
 * - jeu data.gouv `62da71c068871f4c54258c7c`, une ressource CSV par trimestre (~450 Mo) ;
 * - la ressource « nouveau format » est interrogeable par l'API tabulaire de data.gouv
 *   (`https://tabular-api.data.gouv.fr/api/resources/<id>/data/?commune__exact=77288`), colonnes
 *   `commune` (INSEE), `type_de_syndic_benevole_professionnel_non_connu`,
 *   `raison_sociale_du_representant_legal`, `siret_du_representant_legal`, `nombre_total_de_lots`,
 *   `nom_d_usage_de_la_copropriete`, `adresse_de_reference`…
 *
 * Données minimales : syndics professionnels seulement (un syndic bénévole est souvent un
 * copropriétaire, une personne physique : jamais retenu) ; aucun nom de personne.
 */
import { z } from "zod";
import { VeilleSourceError, type FetchLike } from "./sources";

export const RNIC_DATASET_URL = "https://www.data.gouv.fr/api/1/datasets/62da71c068871f4c54258c7c/";
export const TABULAR_API = "https://tabular-api.data.gouv.fr/api/resources";
const TIMEOUT_MS = 20_000;
/** Copropriétés lues au plus par commune (pages de 200). */
export const RNIC_MAX_ROWS_PER_COMMUNE = 1_000;

async function getJson(fetchImpl: FetchLike, url: string): Promise<{ ok: boolean; status: number; json: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { signal: controller.signal, headers: { accept: "application/json" } });
    return { ok: res.ok, status: res.status, json: res.ok ? await res.json() : null };
  } catch {
    throw new VeilleSourceError("Registre des copropriétés", "service injoignable");
  } finally {
    clearTimeout(timer);
  }
}

const DatasetSchema = z.object({
  resources: z.array(z.object({ id: z.string(), title: z.string(), format: z.string().nullish(), last_modified: z.string().nullish() })),
});

/** Ressource du registre la plus récente interrogeable par l'API tabulaire (« nouveau format » d'abord). */
export async function latestRnicResource(fetchImpl: FetchLike): Promise<string> {
  const dataset = await getJson(fetchImpl, RNIC_DATASET_URL);
  const parsed = DatasetSchema.safeParse(dataset.json);
  if (!parsed.success) throw new VeilleSourceError("Registre des copropriétés", "description du jeu de données illisible");
  const csv = parsed.data.resources
    .filter((r) => (r.format ?? "").toLowerCase() === "csv" && !/dictionnaire/i.test(r.title))
    .sort((a, b) => Number(/nouveau format/i.test(b.title)) - Number(/nouveau format/i.test(a.title)) || (b.last_modified ?? "").localeCompare(a.last_modified ?? ""));
  for (const r of csv.slice(0, 4)) {
    const probe = await getJson(fetchImpl, `${TABULAR_API}/${r.id}/data/?page_size=1`);
    if (probe.ok) return r.id;
  }
  throw new VeilleSourceError("Registre des copropriétés", "aucune ressource interrogeable");
}

const RowSchema = z.looseObject({
  commune: z.coerce.string(),
  type_de_syndic_benevole_professionnel_non_connu: z.string().nullish(),
  raison_sociale_du_representant_legal: z.string().nullish(),
  siret_du_representant_legal: z.union([z.string(), z.number()]).nullish(),
  commune_du_representant_legal: z.string().nullish(),
  nom_d_usage_de_la_copropriete: z.string().nullish(),
  adresse_de_reference: z.string().nullish(),
  nombre_total_de_lots: z.union([z.number(), z.string()]).nullish(),
});
export type RnicRow = z.infer<typeof RowSchema>;

const PageSchema = z.object({ data: z.array(RowSchema), links: z.object({ next: z.string().nullish() }).nullish() });

/** Copropriétés gérées par un syndic PROFESSIONNEL dans une commune (code INSEE). */
export async function fetchCommuneCopros(fetchImpl: FetchLike, resourceId: string, citycode: string): Promise<RnicRow[]> {
  if (!/^(\d{2}|2A|2B)\d{3}$/.test(citycode) || !/^[0-9a-f-]{36}$/i.test(resourceId)) return [];
  const params = new URLSearchParams({ commune__exact: citycode, type_de_syndic_benevole_professionnel_non_connu__exact: "professionnel", page_size: "200" });
  let url: string | null = `${TABULAR_API}/${resourceId}/data/?${params}`;
  const rows: RnicRow[] = [];
  while (url && rows.length < RNIC_MAX_ROWS_PER_COMMUNE) {
    const page = await getJson(fetchImpl, url);
    if (!page.ok) throw new VeilleSourceError("Registre des copropriétés", `réponse HTTP ${page.status}`);
    const parsed = PageSchema.safeParse(page.json);
    if (!parsed.success) throw new VeilleSourceError("Registre des copropriétés", "réponse inattendue");
    rows.push(...parsed.data.data);
    const next = parsed.data.links?.next ?? null;
    url = next && next.startsWith(`${TABULAR_API}/`) ? next : null;
  }
  return rows;
}

export type SyndicProspect = {
  source: "veille_rnic";
  ref: string;
  siren: string | null;
  name: string;
  city: string | null;
  coproCount: number;
  lots: number;
  /** Quelques immeubles gérés dans la zone (nom d'usage et adresse : des bâtiments, pas des personnes). */
  buildings: Array<{ name: string | null; address: string | null }>;
};

function lotsOf(v: RnicRow["nombre_total_de_lots"]): number {
  const n = typeof v === "number" ? v : Number(String(v ?? "").trim());
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

/** Regroupe les copropriétés de la zone par syndic professionnel (SIREN, sinon raison sociale). */
export function syndicsFromRows(rows: readonly RnicRow[]): SyndicProspect[] {
  const bySyndic = new Map<string, SyndicProspect>();
  for (const r of rows) {
    if ((r.type_de_syndic_benevole_professionnel_non_connu ?? "").toLowerCase() !== "professionnel") continue;
    const name = (r.raison_sociale_du_representant_legal ?? "").replace(/\s+/g, " ").trim();
    if (!name || /^non connu$/i.test(name)) continue;
    const siret = String(r.siret_du_representant_legal ?? "").replace(/\D/g, "");
    const siren = siret.length >= 9 ? siret.slice(0, 9) : null;
    const key = siren ?? name.toUpperCase();
    const current = bySyndic.get(key) ?? {
      source: "veille_rnic" as const,
      ref: `rnic:${key}`.slice(0, 120),
      siren,
      name: name.slice(0, 200),
      city: r.commune_du_representant_legal?.trim() || null,
      coproCount: 0,
      lots: 0,
      buildings: [],
    };
    current.coproCount += 1;
    current.lots += lotsOf(r.nombre_total_de_lots);
    if (current.buildings.length < 5) {
      const clean = (v: string | null | undefined) => (v && !/^non connu$/i.test(v.trim()) ? v.trim().slice(0, 120) : null);
      current.buildings.push({ name: clean(r.nom_d_usage_de_la_copropriete), address: clean(r.adresse_de_reference) });
    }
    bySyndic.set(key, current);
  }
  return [...bySyndic.values()].sort((a, b) => b.coproCount - a.coproCount || b.lots - a.lots);
}
