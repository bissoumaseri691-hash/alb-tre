/**
 * Agent 5 — commerces et cabinets déjà installés autour du dépôt (répertoire Sirene, lu dans
 * l'API Recherche d'entreprises de la DINUM, publique, sans clé).
 *
 * Documentation officielle lue le 13 décembre 2026 (openapi.json), format vérifié sur l'API :
 * - `GET /near_point?lat&long&radius` : établissements autour d'un point (rayon en km, 50 au
 *   plus) ; filtre `activite_principale` sur le code NAF EXACT (« 10.71C » ; « 10.71 » ne trouve
 *   rien) ; `per_page` 25 au plus ; `minimal=true&include=matching_etablissements` (aucun
 *   dirigeant n'est lu) ; 7 requêtes par seconde au plus, puis HTTP 429 et `Retry-After` ;
 * - `matching_etablissements` : les établissements de l'entreprise PROCHES du point, quelle que
 *   soit leur activité : le code garde celui dont l'activité est celle demandée.
 *
 * Lu seulement quand la recherche d'email du matin a encore de la place (réglage
 * `veille.commercesParJour`), dans le rayon `veille.commercesRayonKm` autour du dépôt, les
 * activités dans l'ordre de priorité du réglage. Jamais retenus : entreprise opposée à la prospection commerciale,
 * non diffusible, cessée, entrepreneur individuel (une personne physique), activité exclue ;
 * établissement fermé ou non diffusible ; hors du rayon ; commune exclue de la zone ; entreprise déjà connue (même SIREN chez un
 * contact, client compris). Un prospect = un établissement (référence : son SIRET).
 */
import { inArray, sql, TransactionRollbackError } from "drizzle-orm";
import { z } from "zod";
import { contacts, leads } from "@/db/schema";
import type { Db } from "@/db/types";
import { evaluateZone, getActiveServiceArea, NoActiveServiceAreaError } from "@/lib/geo";
import { getSetting } from "@/lib/settings";
import {
  annuaireGet,
  coordinate,
  EFFECTIF_LABELS,
  enrichmentBonus,
  screenCompany,
  trimmedText,
  type CompanyEnrichment,
  type CompanyFacts,
  type NafRules,
  type ScreeningRejection,
} from "./entreprises";
import type { FetchLike } from "./sources";

export const NEAR_POINT_URL = "https://recherche-entreprises.api.gouv.fr/near_point";
export const MAX_NEAR_POINT_RADIUS_KM = 50;
export const NEAR_POINT_PER_PAGE = 25;
/** Pages lues par jour, au plus (25 entreprises chacune, une toutes les 150 ms : 9 secondes). */
export const MAX_DIRECTORY_PAGES_PER_RUN = 60;
/** Nouveaux commerces d'une même activité par jour, au plus : plusieurs activités chaque jour. */
export const MAX_PER_ACTIVITY_PER_RUN = 3;
/** Écart entre deux lectures : moins de 7 requêtes par seconde (limite de l'API). */
export const DIRECTORY_SPACING_MS = 150;

const EstablishmentSchema = z.object({
  siret: trimmedText,
  adresse: trimmedText,
  code_postal: trimmedText,
  commune: trimmedText,
  libelle_commune: trimmedText,
  latitude: z.union([z.string(), z.number()]).nullish(),
  longitude: z.union([z.string(), z.number()]).nullish(),
  etat_administratif: trimmedText,
  activite_principale: trimmedText,
  nom_commercial: trimmedText,
  liste_enseignes: z.array(z.string()).nullish(),
  statut_diffusion_etablissement: trimmedText,
});

const UnitSchema = z.object({
  siren: z.string(),
  nom_complet: trimmedText,
  nom_raison_sociale: trimmedText,
  activite_principale: trimmedText,
  tranche_effectif_salarie: trimmedText,
  categorie_entreprise: trimmedText,
  etat_administratif: trimmedText,
  nature_juridique: trimmedText,
  statut_diffusion: trimmedText,
  nombre_etablissements_ouverts: z.number().int().nullish(),
  opposition_diffusion_commerciale: z.boolean().nullish(),
  matching_etablissements: z.array(EstablishmentSchema).nullish(),
});

const PageSchema = z.object({
  results: z.array(z.unknown()),
  total_pages: z.number().int().nullish(),
});

/** Établissement retenu, gardé avec le prospect (`raw_payload.veille`). Aucune personne. */
export type LocalBusinessProspect = {
  source: "veille_sirene";
  /** SIRET de l'établissement (référence unique du prospect). */
  ref: string;
  siren: string;
  /** Enseigne, sinon nom commercial, sinon dénomination. */
  name: string;
  /** Dénomination de l'entreprise, quand elle diffère de l'enseigne. */
  legalName: string | null;
  naf: string;
  /** Libellé du réglage (« Boulangeries »). */
  activity: string;
  address: string | null;
  postcode: string | null;
  citycode: string | null;
  city: string | null;
  lat: number;
  lng: number;
};

export type LocalBusinessVerdict =
  | {
      keep: true;
      prospect: LocalBusinessProspect;
      enrichment: CompanyEnrichment;
    }
  | {
      keep: false;
      reason: ScreeningRejection | "non_diffusible" | "sans_etablissement" | "illisible";
    };

/**
 * Décision du code sur une entreprise de l'annuaire (fonction pure) : filtres de l'entreprise
 * (les mêmes que pour les sociétés nouvelles), puis premier établissement ouvert, diffusible,
 * localisé, dont l'activité est l'une de celles demandées.
 */
export function localBusinessFromResult(raw: unknown, activities: ReadonlyMap<string, string>, rules: NafRules, now: Date): LocalBusinessVerdict {
  const parsed = UnitSchema.safeParse(raw);
  if (!parsed.success || !/^\d{9}$/.test(parsed.data.siren)) return { keep: false, reason: "illisible" };
  const u = parsed.data;
  const facts: CompanyFacts = {
    siren: u.siren,
    nom: (u.nom_complet ?? u.nom_raison_sociale)?.slice(0, 200) ?? null,
    naf: u.activite_principale,
    effectif: u.tranche_effectif_salarie,
    effectifLibelle: u.tranche_effectif_salarie ? (EFFECTIF_LABELS[u.tranche_effectif_salarie] ?? null) : null,
    categorie: u.categorie_entreprise,
    natureJuridique: u.nature_juridique,
    active: u.etat_administratif === "A",
    etablissementsOuverts: u.nombre_etablissements_ouverts ?? null,
    siege: null,
    oppositionProspection: u.opposition_diffusion_commerciale === true,
    luLe: now.toISOString(),
  };
  const verdict = screenCompany(facts, rules);
  if (!verdict.keep) return { keep: false, reason: verdict.reason };
  if (u.statut_diffusion !== "O") return { keep: false, reason: "non_diffusible" };

  for (const e of u.matching_etablissements ?? []) {
    const activity = e.activite_principale ? activities.get(e.activite_principale) : undefined;
    const lat = coordinate(e.latitude, 90);
    const lng = coordinate(e.longitude, 180);
    if (!activity || e.etat_administratif !== "A" || e.statut_diffusion_etablissement !== "O") continue;
    if (!e.siret || !/^\d{14}$/.test(e.siret) || !e.siret.startsWith(u.siren) || lat === null || lng === null) continue;
    const sign = (e.liste_enseignes ?? []).map((x) => x.trim()).find(Boolean) ?? e.nom_commercial;
    const name = (sign ?? facts.nom ?? "").slice(0, 200);
    if (!name) continue;
    return {
      keep: true,
      prospect: {
        source: "veille_sirene",
        ref: e.siret,
        siren: u.siren,
        name,
        legalName: facts.nom && facts.nom !== name ? facts.nom : null,
        naf: e.activite_principale!,
        activity,
        address: e.adresse?.slice(0, 300) ?? null,
        postcode: e.code_postal,
        citycode: e.commune,
        city: e.libelle_commune,
        lat,
        lng,
      },
      enrichment: {
        ...facts,
        nafVerdict: verdict.naf.verdict,
        nafLibelle: verdict.naf.libelle ?? activity,
      },
    };
  }
  return { keep: false, reason: "sans_etablissement" };
}

/** Note du code : activité recherchée et taille, comme pour les sociétés nouvelles. */
export function localBusinessScore(enrichment: CompanyEnrichment): number {
  return Math.min(
    100,
    40 +
      enrichmentBonus(enrichment, {
        verdict: enrichment.nafVerdict,
        libelle: enrichment.nafLibelle,
      }),
  );
}

export type LocalBusinessDeps = {
  db: Db;
  fetch: FetchLike;
  now: () => Date;
  /** Attente injectée (tests) ; par défaut un vrai délai. */
  sleep?: (ms: number) => Promise<void>;
  reportError?: (err: unknown, context: Record<string, unknown>) => void;
};

export type LocalBusinessCollect = {
  status: "ok" | "coupe" | "sans_zone";
  newLeadIds: string[];
  /** Pages lues et entreprises écartées (opposition, cessée, personne physique…). */
  pages: number;
  ecartees: number;
  panne: string | null;
};

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** SIREN déjà connus (n'importe quel contact : client, demande, prospect). */
async function knownSirens(db: Db, sirens: readonly string[]): Promise<Set<string>> {
  if (sirens.length === 0) return new Set();
  const rows = await db
    .select({ siren: sql<string>`left(${contacts.siret}, 9)` })
    .from(contacts)
    .where(inArray(sql`left(${contacts.siret}, 9)`, [...sirens]));
  return new Set(rows.map((r) => r.siren));
}

async function storeLocalBusiness(db: Db, p: LocalBusinessProspect, enrichment: CompanyEnrichment, distanceKm: number, now: Date): Promise<string | null> {
  try {
    return await db.transaction(async (tx) => {
      const [contact] = await tx
        .insert(contacts)
        .values({
          type: "pro",
          companyName: p.name,
          siret: p.ref,
          city: p.city,
          postcode: p.postcode,
        })
        .returning({ id: contacts.id });
      const [lead] = await tx
        .insert(leads)
        .values({
          contactId: contact.id,
          source: p.source,
          sourceRef: p.ref,
          status: "nouveau",
          segment: "bureaux_commerces",
          service: "vitres_professionnels",
          score: localBusinessScore(enrichment),
          customerMessage: `Activité : ${p.activity}. Établissement déjà installé${p.city ? ` à ${p.city}` : " dans la zone"}.`,
          rawPayload: { veille: { ...p, entreprise: enrichment } },
          city: p.city,
          postcode: p.postcode,
          addressLabel: p.address,
          citycode: p.citycode,
          lat: p.lat,
          lng: p.lng,
          distanceKm,
          receivedAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: leads.id });
      // Déjà enregistré (même SIRET) : rien n'est gardé, pas même la fiche du contact.
      if (!lead) tx.rollback();
      return lead.id;
    });
  } catch (err) {
    if (err instanceof TransactionRollbackError) return null;
    throw err;
  }
}

/**
 * Lit l'annuaire autour du dépôt (rayon `veille.commercesRayonKm`), activité par activité dans
 * l'ordre de priorité du réglage, trois nouveaux commerces au plus par activité, jusqu'à
 * `wanted` (ou la limite de pages du jour). Gardés : dans ce rayon ou dans la zone desservie,
 * jamais dans une commune exclue. Une panne de l'annuaire arrête la lecture : les commerces déjà
 * enregistrés sont gardés. `only` (essai) : ces codes NAF de la liste seulement.
 */
export async function collectLocalBusinesses(deps: LocalBusinessDeps, wanted: number, only?: readonly string[]): Promise<LocalBusinessCollect> {
  const result: LocalBusinessCollect = {
    status: "ok",
    newLeadIds: [],
    pages: 0,
    ecartees: 0,
    panne: null,
  };
  const veille = await getSetting(deps.db, "veille");
  const want = Math.min(wanted, veille.commercesParJour);
  const list = only ? veille.commercesNaf.filter((e) => only.includes(e.code)) : veille.commercesNaf;
  if (want <= 0 || list.length === 0) return { ...result, status: "coupe" };
  let area;
  try {
    area = await getActiveServiceArea(deps.db);
  } catch (err) {
    if (err instanceof NoActiveServiceAreaError) return { ...result, status: "sans_zone" };
    throw err;
  }
  const now = deps.now();
  const sleep = deps.sleep ?? realSleep;
  const activities = new Map(list.map((e) => [e.code, e.libelle]));
  const radius = Math.max(1, Math.min(veille.commercesRayonKm, MAX_NEAR_POINT_RADIUS_KM));
  const seen = new Set<string>();

  outer: for (const entry of list) {
    let fromActivity = 0;
    for (let page = 1; fromActivity < MAX_PER_ACTIVITY_PER_RUN; page += 1) {
      if (result.pages >= MAX_DIRECTORY_PAGES_PER_RUN) break outer;
      const params = new URLSearchParams({
        lat: String(area.depotLat),
        long: String(area.depotLng),
        radius: String(radius),
        activite_principale: entry.code,
        per_page: String(NEAR_POINT_PER_PAGE),
        page: String(page),
        minimal: "true",
        include: "matching_etablissements",
      });
      let json: unknown;
      try {
        await sleep(DIRECTORY_SPACING_MS);
        result.pages += 1;
        json = await annuaireGet({ fetch: deps.fetch, now: deps.now, sleep }, `${NEAR_POINT_URL}?${params}`);
      } catch (err) {
        deps.reportError?.(err, { source: "veille.commerces" });
        result.panne = err instanceof Error ? err.message : "erreur";
        break outer;
      }
      const parsed = PageSchema.safeParse(json);
      if (!parsed.success) {
        result.panne = "réponse inattendue de l'annuaire";
        break outer;
      }
      const kept: Array<Extract<LocalBusinessVerdict, { keep: true }>> = [];
      for (const raw of parsed.data.results) {
        const verdict = localBusinessFromResult(raw, activities, veille, now);
        if (!verdict.keep) {
          if (verdict.reason !== "sans_etablissement") result.ecartees += 1;
          continue;
        }
        if (seen.has(verdict.prospect.siren)) continue;
        seen.add(verdict.prospect.siren);
        kept.push(verdict);
      }
      const known = await knownSirens(
        deps.db,
        kept.map((k) => k.prospect.siren),
      );
      for (const { prospect, enrichment } of kept) {
        if (known.has(prospect.siren)) continue;
        const zone = evaluateZone({ lat: prospect.lat, lng: prospect.lng, citycode: prospect.citycode }, area);
        if (zone.rule === "commune_exclue" || (!zone.inZone && zone.distanceKm > radius)) continue;
        const id = await storeLocalBusiness(deps.db, prospect, enrichment, zone.distanceKm, now);
        if (!id) continue;
        result.newLeadIds.push(id);
        fromActivity += 1;
        if (result.newLeadIds.length >= want) break outer;
        if (fromActivity >= MAX_PER_ACTIVITY_PER_RUN) break;
      }
      if (parsed.data.results.length < NEAR_POINT_PER_PAGE || page >= (parsed.data.total_pages ?? page)) break;
    }
  }
  return result;
}
