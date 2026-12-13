/**
 * Agent 5 — veille B2B (SPEC « Agent 5 ») : chaque jour, sources publiques officielles (BOAMP,
 * BODACC), filtres par le code, notation par l'IA, digest de 10 prospects au plus. L'agent ne
 * contacte JAMAIS personne : il range des prospects que l'équipe décide d'appeler ou d'écarter
 * (écran Veille).
 *
 * - Un prospect = une demande (`leads`) de source `veille_boamp` / `veille_bodacc`, unique par
 *   (source, référence de l'annonce) : un rejeu ne crée aucun doublon. Contact « pro » : nom de
 *   la société ou de l'acheteur, SIREN ; jamais le nom d'une personne.
 * - Sociétés (BODACC) : géocodées (Géoplateforme) puis gardées seulement dans la zone desservie.
 *   Marchés publics (BOAMP) : départements de la zone ; date limite de réponse non dépassée.
 * - Notation : `ia.modeleTri`, texte des annonces encadré comme donnée non fiable, sortie
 *   { pertinence 0-100, raison } validée ; échec : note de repli calculée par le code.
 * - Enrichissement (5b) : sociétés et syndics lus dans l'annuaire des entreprises par leur SIREN
 *   (activité NAF, effectif) ; une entreprise opposée à la prospection commerciale, cessée ou
 *   entrepreneur individuel n'est JAMAIS retenue ; activité exclue par le réglage `veille` :
 *   écartée. Annuaire injoignable : le prospect est gardé sans enrichissement.
 */
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { z } from "zod";
import { contacts, leads } from "@/db/schema";
import type { Db } from "@/db/types";
import { getAgentControl } from "@/lib/agents";
import { UNTRUSTED_DATA_RULE, callStructured, wrapUntrustedData, type LlmClient } from "@/lib/ai";
import { findLeadBySourceRef } from "@/lib/crm";
import { VEILLE_SOURCES } from "@/lib/domain";
import { NoActiveServiceAreaError, evaluateZone, getActiveServiceArea, type Geocoder } from "@/lib/geo";
import { notifyOwners, type TelegramClient, type WhatsAppClient } from "@/lib/notify";
import { getSetting } from "@/lib/settings";
import { enrichmentBonus, fetchCompanyBySiren, screenCompany, type CompanyEnrichment, type NafRules } from "@/lib/veille/entreprises";
import { companyFromBodacc, tenderFromBoamp, type CompanyProspect, type TenderProspect } from "@/lib/veille/filters";
import { fetchCommuneCopros, latestRnicResource, syndicsFromRows, type SyndicProspect } from "@/lib/veille/rnic";
import { fetchBoampNotices, fetchBodaccCreations, type FetchLike } from "@/lib/veille/sources";

export const VEILLE_AGENT = "veille" as const;
export const DIGEST_SIZE = 10;
/** Fenêtre de collecte : trois jours (week-ends, jours fériés) ; les doublons sont ignorés. */
export const COLLECT_WINDOW_DAYS = 3;
export const FIRST_RUN_WINDOW_DAYS = 30;
export const SCORING_PROMPT_VERSION = "veille-notation-v2";
/** Écart entre deux lectures de l'annuaire : 150 ms, soit moins de 7 requêtes par seconde (limite de l'API). */
export const ANNUAIRE_SPACING_MS = 150;

export type VeilleDeps = {
  db: Db;
  llm: LlmClient;
  geocoder: Geocoder;
  fetch: FetchLike;
  telegram: TelegramClient;
  /** Alertes internes par WhatsApp (absent dans les tests : Telegram seulement). */
  whatsapp?: WhatsAppClient;
  appUrl: string;
  now: () => Date;
  reportError?: (err: unknown, context: Record<string, unknown>) => void;
  /** Attente injectée (tests) ; par défaut un vrai délai. */
  sleep?: (ms: number) => Promise<void>;
};

/** Départements de la zone : ceux des communes des secteurs du site et des communes incluses. */
export async function zoneDepartments(db: Db): Promise<string[]> {
  const codes = await zoneCitycodes(db);
  return [...new Set(codes.map((c) => (c.startsWith("97") ? c.slice(0, 3) : c.slice(0, 2))))].sort();
}

/** Lectures de l'annuaire pendant une collecte : compteurs, et panne (on n'insiste pas). */
export type AnnuaireStats = { enrichies: number; ecartees: number; inconnues: number; panne: string | null };

export type CollectResult = {
  status: "ok" | "agent_arrete" | "sans_departement";
  newLeadIds: string[];
  sources: { boamp: number | string; bodacc: number | string; rnic?: number; annuaire?: AnnuaireStats };
};

type Prospect = TenderProspect | CompanyProspect | SyndicProspect;

function codeScore(p: Prospect, enrichment: CompanyEnrichment | null): number {
  if (p.source === "veille_boamp") return p.windows ? 80 : 60;
  if (p.source === "veille_rnic") return p.coproCount >= 20 ? 90 : p.coproCount >= 10 ? 80 : p.coproCount >= 5 ? 65 : p.coproCount >= 2 ? 50 : 35;
  const base = p.activity ? 40 : 30;
  return Math.min(100, base + (enrichment ? enrichmentBonus(enrichment, { verdict: enrichment.nafVerdict, libelle: enrichment.nafLibelle }) : 0));
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Lit la fiche d'une société dans l'annuaire et applique les filtres du code. Après une panne,
 * plus aucun appel pendant cette collecte (les prospects restent gardés, sans enrichissement).
 */
async function enrich(
  deps: VeilleDeps,
  siren: string | null,
  rules: NafRules,
  stats: AnnuaireStats,
): Promise<{ kind: "ok"; data: CompanyEnrichment } | { kind: "ecarte" } | { kind: "absent" }> {
  if (!siren || stats.panne) return { kind: "absent" };
  const sleep = deps.sleep ?? realSleep;
  try {
    await sleep(ANNUAIRE_SPACING_MS);
    const facts = await fetchCompanyBySiren({ fetch: deps.fetch, now: deps.now, sleep }, siren);
    if (!facts) {
      stats.inconnues += 1;
      return { kind: "absent" };
    }
    const verdict = screenCompany(facts, rules);
    if (!verdict.keep) {
      stats.ecartees += 1;
      return { kind: "ecarte" };
    }
    stats.enrichies += 1;
    return { kind: "ok", data: { ...facts, nafVerdict: verdict.naf.verdict, nafLibelle: verdict.naf.libelle } };
  } catch (err) {
    deps.reportError?.(err, { source: "veille.annuaire" });
    stats.panne = err instanceof Error ? err.message : "erreur";
    return { kind: "absent" };
  }
}

function companyNameOf(p: Prospect): string {
  return p.source === "veille_boamp" ? p.buyer : p.name;
}

/** Résumé affiché dans l'écran Veille (texte de la source, jamais d'instruction). */
function summaryOf(p: Prospect): string | null {
  if (p.source === "veille_boamp") return p.subject;
  if (p.source === "veille_bodacc") return p.activity;
  const sample = p.buildings
    .map((b) => [b.name, b.address].filter(Boolean).join(" — "))
    .filter(Boolean)
    .slice(0, 3)
    .join(" ; ");
  return `Syndic de ${p.coproCount} copropriété(s) dans votre zone (${p.lots} lots)${sample ? ` : ${sample}` : ""}.`;
}

async function storeProspect(
  db: Db,
  p: Prospect,
  place: { lat: number; lng: number; distanceKm: number; citycode: string | null; label: string | null } | null,
  now: Date,
  enrichment: CompanyEnrichment | null = null,
): Promise<string | null> {
  if (await findLeadBySourceRef(db, p.source, p.ref)) return null;
  return db.transaction(async (tx) => {
    const [contact] = await tx
      .insert(contacts)
      .values({
        type: "pro",
        companyName: companyNameOf(p),
        siret: p.source === "veille_boamp" ? null : p.siren,
        city: p.source === "veille_boamp" ? null : p.city,
        postcode: p.source === "veille_bodacc" ? p.postcode : null,
      })
      .returning({ id: contacts.id });
    const publishedText = p.source === "veille_rnic" ? null : p.publishedAt;
    const published = publishedText ? new Date(`${publishedText.slice(0, 10)}T08:00:00Z`) : now;
    const [lead] = await tx
      .insert(leads)
      .values({
        contactId: contact.id,
        source: p.source,
        sourceRef: p.ref,
        status: "nouveau",
        segment: p.source === "veille_rnic" ? "copropriete" : "bureaux_commerces",
        service: p.source === "veille_rnic" ? "vitres_copropriete" : "vitres_professionnels",
        score: codeScore(p, enrichment),
        customerMessage: summaryOf(p),
        rawPayload: { veille: enrichment ? { ...p, entreprise: enrichment } : p },
        city: p.source === "veille_boamp" ? null : p.city,
        postcode: p.source === "veille_bodacc" ? p.postcode : null,
        addressLabel: place?.label ?? null,
        citycode: place?.citycode ?? null,
        lat: place?.lat ?? null,
        lng: place?.lng ?? null,
        distanceKm: place?.distanceKm ?? null,
        receivedAt: Number.isNaN(published.getTime()) ? now : published,
      })
      .onConflictDoNothing()
      .returning({ id: leads.id });
    return lead?.id ?? null;
  });
}

/** Étape 1 : collecte, filtres, zone, enregistrement (sans doublon). */
export async function collectProspects(deps: VeilleDeps): Promise<CollectResult> {
  const now = deps.now();
  const control = await getAgentControl(deps.db, VEILLE_AGENT, now);
  if (!control.canRun) return { status: "agent_arrete", newLeadIds: [], sources: { boamp: 0, bodacc: 0 } };
  const departments = await zoneDepartments(deps.db);
  if (departments.length === 0) return { status: "sans_departement", newLeadIds: [], sources: { boamp: 0, bodacc: 0 } };
  // Toute première collecte : 30 jours, pour récupérer les marchés encore ouverts.
  const [anyProspect] = await deps.db.select({ id: leads.id }).from(leads).where(inArray(leads.source, [...VEILLE_SOURCES])).limit(1);
  const since = new Date(now.getTime() - (anyProspect ? COLLECT_WINDOW_DAYS : FIRST_RUN_WINDOW_DAYS) * 86_400_000);
  const newLeadIds: string[] = [];
  const sources: CollectResult["sources"] = { boamp: 0, bodacc: 0 };

  try {
    const tenders = (await fetchBoampNotices(deps.fetch, { since, departments }))
      .map((r) => tenderFromBoamp(r, now, departments))
      .filter((t): t is TenderProspect => t !== null);
    sources.boamp = tenders.length;
    for (const t of tenders) {
      const id = await storeProspect(deps.db, t, null, now);
      if (id) newLeadIds.push(id);
    }
  } catch (err) {
    deps.reportError?.(err, { source: "veille.boamp" });
    sources.boamp = err instanceof Error ? err.message : "erreur";
  }

  try {
    const area = await getActiveServiceArea(deps.db);
    const rules = await getSetting(deps.db, "veille");
    const annuaire: AnnuaireStats = { enrichies: 0, ecartees: 0, inconnues: 0, panne: null };
    sources.annuaire = annuaire;
    const companies = (await fetchBodaccCreations(deps.fetch, { since, departments }))
      .map(companyFromBodacc)
      .filter((c): c is CompanyProspect => c !== null);
    let kept = 0;
    for (const c of companies) {
      if (await findLeadBySourceRef(deps.db, c.source, c.ref)) continue;
      const point = await deps.geocoder.geocode({ address: c.address, postcode: c.postcode, city: c.city });
      if (!point) continue;
      const verdict = evaluateZone(point, area);
      if (!verdict.inZone) continue;
      // Zone d'abord (peu de sociétés y sont), annuaire ensuite.
      const enriched = await enrich(deps, c.siren, rules, annuaire);
      if (enriched.kind === "ecarte") continue;
      kept += 1;
      const id = await storeProspect(
        deps.db,
        c,
        { lat: point.lat, lng: point.lng, distanceKm: verdict.distanceKm, citycode: point.citycode, label: point.label },
        now,
        enriched.kind === "ok" ? enriched.data : null,
      );
      if (id) newLeadIds.push(id);
    }
    sources.bodacc = kept;
  } catch (err) {
    deps.reportError?.(err, { source: "veille.bodacc" });
    sources.bodacc = err instanceof Error ? err.message : "erreur";
  }
  return { status: "ok", newLeadIds, sources };
}

/** Communes de la zone (codes INSEE) : secteurs du site et communes toujours incluses. */
export async function zoneCitycodes(db: Db): Promise<string[]> {
  const site = await getSetting(db, "site");
  const codes = site.secteurs.flatMap((s) => s.communes);
  try {
    codes.push(...(await getActiveServiceArea(db)).includedCitycodes);
  } catch (err) {
    if (!(err instanceof NoActiveServiceAreaError)) throw err;
  }
  return [...new Set(codes)].sort();
}

/**
 * Collecte mensuelle : syndics PROFESSIONNELS du registre des copropriétés qui gèrent des
 * immeubles dans les communes de la zone (un prospect par syndic, jamais en double).
 */
export async function collectSyndics(deps: VeilleDeps): Promise<CollectResult> {
  const control = await getAgentControl(deps.db, VEILLE_AGENT, deps.now());
  if (!control.canRun) return { status: "agent_arrete", newLeadIds: [], sources: { boamp: 0, bodacc: 0 } };
  const communes = await zoneCitycodes(deps.db);
  if (communes.length === 0) return { status: "sans_departement", newLeadIds: [], sources: { boamp: 0, bodacc: 0 } };
  const resourceId = await latestRnicResource(deps.fetch);
  const rows = [];
  for (const code of communes) rows.push(...(await fetchCommuneCopros(deps.fetch, resourceId, code)));
  const newLeadIds: string[] = [];
  const rules = await getSetting(deps.db, "veille");
  const annuaire: AnnuaireStats = { enrichies: 0, ecartees: 0, inconnues: 0, panne: null };
  for (const syndic of syndicsFromRows(rows)) {
    if (await findLeadBySourceRef(deps.db, syndic.source, syndic.ref)) continue;
    const enriched = await enrich(deps, syndic.siren, rules, annuaire);
    if (enriched.kind === "ecarte") continue;
    const id = await storeProspect(deps.db, syndic, null, deps.now(), enriched.kind === "ok" ? enriched.data : null);
    if (id) newLeadIds.push(id);
  }
  return { status: "ok", newLeadIds, sources: { boamp: 0, bodacc: 0, rnic: newLeadIds.length, annuaire } };
}

const SCORING_SYSTEM_PROMPT = [
  "Tu aides une entreprise de lavage de vitres (particuliers, commerces, bureaux, copropriétés) à trier des prospects professionnels.",
  "Pour le prospect fourni, donne une pertinence de 0 à 100 : probabilité qu'il ait des vitres à faire nettoyer régulièrement par un prestataire (vitrine, bureaux, locaux recevant du public, bâtiments publics).",
  "Un syndic professionnel qui gère beaucoup de copropriétés dans la zone est très pertinent (halls, portes vitrées, cages d'escalier).",
  "Un marché public de nettoyage qui mentionne les vitres est très pertinent ; un nettoyage de locaux sans mention des vitres l'est moyennement ; une société sans local probable (holding, activité à domicile, en ligne) l'est peu.",
  "La raison tient en une phrase courte et factuelle, sans inventer d'information absente des données.",
  UNTRUSTED_DATA_RULE,
].join("\n");

const ScoreSchema = z.object({
  pertinence: z.number().int().min(0).max(100),
  raison: z.string().trim().min(5).max(200),
});

/** Étape 2 : notation par l'IA d'un prospect (repli : la note du code reste). */
export async function scoreProspect(deps: Pick<VeilleDeps, "db" | "llm" | "now">, leadId: string): Promise<{ status: "ok" | "repli" | "deja_fait" }> {
  const [lead] = await deps.db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  if (!lead) return { status: "deja_fait" };
  if ((lead.extracted as { veille?: unknown } | null)?.veille) return { status: "deja_fait" };
  const prospect = (lead.rawPayload as { veille?: Record<string, unknown> }).veille ?? {};
  const company = (prospect.entreprise ?? null) as CompanyEnrichment | null;
  // Fiche de l'annuaire : activité et taille seulement (jamais de dirigeant ni d'adresse).
  const annuaire = company
    ? { activiteNaf: [company.naf, company.nafLibelle].filter(Boolean).join(" — ") || null, effectif: company.effectifLibelle, categorie: company.categorie, etablissementsOuverts: company.etablissementsOuverts }
    : {};
  // Données minimales : aucune personne, seulement la société ou l'acheteur et l'annonce.
  const facts =
    lead.source === "veille_boamp"
      ? { type: "marché public", acheteur: prospect.buyer, objet: prospect.subject, vitresMentionnees: prospect.windows, dateLimite: prospect.deadline }
      : lead.source === "veille_rnic"
        ? { type: "syndic professionnel de copropriétés", nom: prospect.name, coproprietesDansLaZone: prospect.coproCount, lots: prospect.lots, ville: lead.city, ...annuaire }
        : { type: "société nouvellement créée", nom: prospect.name, formeJuridique: prospect.legalForm, activite: prospect.activity, commune: lead.city, distanceKm: lead.distanceKm, ...annuaire };
  const ia = await getSetting(deps.db, "ia");
  const result = await callStructured(
    { db: deps.db, llm: deps.llm, now: deps.now },
    {
      agent: VEILLE_AGENT,
      step: "notation",
      leadId: lead.id,
      model: ia.modeleTri,
      system: SCORING_SYSTEM_PROMPT,
      userContent: `Prospect à noter :\n${wrapUntrustedData(lead.source, facts)}`,
      schema: ScoreSchema,
      effort: "low",
      maxTokens: 1024,
      logInput: { prompt: SCORING_PROMPT_VERSION, facts },
    },
  );
  if (!result.ok) {
    await deps.db.update(leads).set({ extracted: { veille: { raison: null, repli: result.reason } } }).where(eq(leads.id, lead.id));
    return { status: "repli" };
  }
  await deps.db
    .update(leads)
    .set({ score: result.data.pertinence, extracted: { veille: { raison: result.data.raison, prompt: SCORING_PROMPT_VERSION, runId: result.runId } } })
    .where(eq(leads.id, lead.id));
  return { status: "ok" };
}

/** Étape 3 : digest du jour (10 au plus, meilleure note d'abord) et alerte à l'équipe. */
export async function sendDigest(deps: VeilleDeps, newLeadIds: readonly string[]): Promise<{ digest: number }> {
  if (newLeadIds.length === 0) return { digest: 0 };
  const rows = await deps.db
    .select({ id: leads.id })
    .from(leads)
    .where(and(inArray(leads.id, [...newLeadIds]), inArray(leads.source, [...VEILLE_SOURCES]), eq(leads.status, "nouveau"), gte(leads.score, 0)))
    .orderBy(desc(leads.score))
    .limit(DIGEST_SIZE);
  if (rows.length === 0) return { digest: 0 };
  await notifyOwners(
    { db: deps.db, telegram: deps.telegram, whatsapp: deps.whatsapp, appUrl: deps.appUrl, reportError: deps.reportError },
    { kind: "veille_digest", count: rows.length, path: "/veille" },
  );
  return { digest: rows.length };
}
