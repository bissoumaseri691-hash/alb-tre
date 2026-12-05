/**
 * Filtres par le code de la veille B2B (avant toute notation par l'IA) — fonctions pures.
 * - BOAMP : avis de marché de nettoyage encore ouverts ; « vitres » repérées (objet, ou CPV
 *   9091130x « services de nettoyage de vitres »).
 * - BODACC : personnes morales seulement (jamais une personne physique : SPEC, « aucune source
 *   de particuliers ») ; activités sans locaux à vitres écartées.
 */
import type { BoampRecord, BodaccRecord } from "./sources";

export type TenderProspect = {
  source: "veille_boamp";
  ref: string;
  buyer: string;
  subject: string;
  windows: boolean;
  publishedAt: string | null;
  deadline: string | null;
  url: string | null;
  departments: string[];
};

const WINDOWS_RE = /vitr(e|es|ée|ées|erie)\b|surfaces? vitr|baies? vitr|vitrages?/i;
const WINDOW_CPV_RE = /\b909113\d\d\b/;

export function tenderFromBoamp(r: BoampRecord, now: Date, departments: readonly string[]): TenderProspect | null {
  const subject = (r.objet ?? "").trim();
  if (!subject) return null;
  if ((r.nature_libelle ?? "") !== "Avis de marché") return null;
  const deps = r.code_departement;
  if (!deps.some((d) => departments.includes(d))) return null;
  // Achat de matériel ou travaux : pas une prestation de nettoyage.
  if (r.type_marche.length > 0 && !r.type_marche.some((t) => /services/i.test(t))) return null;
  const cleaning = r.descripteur_libelle.some((d) => /nettoyage/i.test(d)) || /nettoyage|propreté/i.test(subject);
  const windows = WINDOWS_RE.test(subject) || WINDOW_CPV_RE.test(r.donnees ?? "");
  // Marché de vitrerie (pose de vitres) sans nettoyage : pas pour nous.
  if (!cleaning && !(windows && /nettoyage|lavage/i.test(subject + (r.donnees ?? "")))) return null;
  if (r.datelimitereponse && new Date(r.datelimitereponse).getTime() < now.getTime()) return null;
  return {
    source: "veille_boamp",
    ref: r.idweb,
    buyer: (r.nomacheteur ?? "Acheteur public").trim().slice(0, 200),
    subject: subject.slice(0, 500),
    windows,
    publishedAt: r.dateparution ?? null,
    deadline: r.datelimitereponse ?? null,
    url: r.url_avis ?? null,
    departments: deps,
  };
}

export type CompanyProspect = {
  source: "veille_bodacc";
  ref: string;
  siren: string | null;
  name: string;
  legalForm: string | null;
  activity: string | null;
  address: string | null;
  postcode: string | null;
  city: string | null;
  publishedAt: string | null;
  url: string | null;
};

/** Activités sans vitrine ni locaux d'accueil : écartées d'office. */
const EXCLUDED_ACTIVITY_RE = /holding|prise de participations?|gestion de (son|ses) patrimoine|location (de|d') ?(terrains|biens immobiliers)|sci\b|transport routier|taxi|vtc|livraison|e-?commerce|vente (en ligne|à distance)|conseil (en|aux) (entreprises|gestion)|activités? informatiques?|développement (web|informatique)|travaux de (gros|second) œuvre|maçonnerie|plomberie|électricité générale/i;

function parseJson(text: string | null | undefined): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value == null ? [] : [value];
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Société créée ou immatriculée, ou null (personne physique, données illisibles, activité écartée). */
export function companyFromBodacc(r: BodaccRecord): CompanyProspect | null {
  const people = asArray((parseJson(r.listepersonnes) as { personne?: unknown } | null)?.personne);
  const company = people.find((p): p is Record<string, unknown> => typeof p === "object" && p !== null && (p as Record<string, unknown>).typePersonne === "pm");
  // Une annonce qui ne concerne pas UNE personne morale (personne physique, ou plusieurs) est ignorée.
  if (!company || people.length !== 1) return null;
  const name = str(company.denomination);
  if (!name) return null;
  const establishments = asArray((parseJson(r.listeetablissements) as { etablissement?: unknown } | null)?.etablissement);
  const activity = establishments.map((e) => str((e as Record<string, unknown>)?.activite)).find(Boolean) ?? null;
  if (activity && EXCLUDED_ACTIVITY_RE.test(activity)) return null;
  const legalForm = str(company.formeJuridique);
  // Sociétés civiles (immobilières, de moyens, holdings civiles) : pas de locaux à entretenir.
  if (legalForm && /soci[ée]t[ée] civile/i.test(legalForm)) return null;
  const seat = (company.adresseSiegeSocial ?? null) as Record<string, unknown> | null;
  const street = seat ? [str(seat.numeroVoie), str(seat.typeVoie), str(seat.nomVoie)].filter(Boolean).join(" ") : "";
  const sirenRaw = str((company.numeroImmatriculation as Record<string, unknown> | undefined)?.numeroIdentification) ?? r.registre[0] ?? null;
  const siren = sirenRaw ? sirenRaw.replace(/\s/g, "") : null;
  return {
    source: "veille_bodacc",
    ref: r.id,
    siren: siren && /^\d{9}$/.test(siren) ? siren : null,
    name: name.slice(0, 200),
    legalForm,
    activity: activity ? activity.slice(0, 500) : null,
    address: street || null,
    postcode: str(seat?.codePostal) ?? str(r.cp),
    city: str(seat?.ville) ?? str(r.ville),
    publishedAt: r.dateparution ?? null,
    url: r.url_complete ?? null,
  };
}
