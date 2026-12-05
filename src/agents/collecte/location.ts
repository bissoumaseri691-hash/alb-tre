import { createHash } from "node:crypto";
import type { Lead } from "@/db/schema";
import { updateLeadLocation } from "@/lib/crm";
import {
  cleanPostcode,
  evaluateZone,
  getActiveServiceArea,
  type GeocodeQuery,
  type GeocodeResult,
  type Geocoder,
  type ZoneArea,
  type ZoneVerdict,
} from "@/lib/geo";
import { loadLead } from "./context";
import { COLLECTE_EVENT_TYPES, recordLeadEventOnce } from "./journal";
import { COLLECTE_ACTOR, type CollecteDeps, type GeocodeStepResult } from "./types";

/**
 * Géocodage du lieu d'une demande et contrôle de zone (SPEC « Agent 1 », étape 2).
 *
 * Le lieu géocodé est celui de la DEMANDE (`leads.address_raw`, `postcode`, `city`), qu'il vienne
 * du formulaire ou, à défaut, de l'extraction IA (fusion faite par `extractLeadStep`).
 *
 * Fiabilité — un refus « hors zone » part automatiquement au client : il ne doit jamais reposer
 * sur un lieu deviné. Constat sur le service réel (Géoplateforme, 05/12/2026) : sans code postal,
 * un nom de commune désigne souvent un homonyme lointain (« Évry » → Évry dans l'Yonne et non
 * Évry-Courcouronnes ; « Montereau » → Loiret ; « Savigny » → Rhône). D'où les règles :
 * - une rue sans commune ni code postal n'est pas géocodée ;
 * - sans code postal fourni par le client, un résultat HORS zone n'est pas retenu : la
 *   localisation reste à confirmer (champ manquant « localisation », demandé au client) ;
 * - si l'adresse trouvée n'est pas dans le code postal fourni, on compare avec la commune de ce
 *   code postal : verdicts de zone identiques → on garde le lieu ; verdicts contraires → à confirmer.
 * Un lieu non retenu n'est jamais écrit sur la demande.
 */

export type GeocodeFailure = "aucun_resultat" | "adresse_sans_commune" | "commune_a_confirmer" | "lieu_incoherent";

type RawLocation = Pick<Lead, "addressRaw" | "postcode" | "city">;

/** Dernier code postal (5 chiffres isolés) présent dans un texte d'adresse, sinon null. */
export function extractPostcodeFromText(text: string | null | undefined): string | null {
  const matches = [...(text ?? "").matchAll(/(?<!\d)\d{5}(?!\d)/g)];
  return matches.length > 0 ? matches[matches.length - 1][0] : null;
}

/** Vrai si la demande porte un lieu saisi (adresse, code postal ou ville). */
export function hasRawLocation(lead: RawLocation): boolean {
  return Boolean(lead.addressRaw || lead.postcode || lead.city);
}

/** Vrai si la demande est géocodée. */
export function isGeocoded(lead: Pick<Lead, "lat" | "lng">): lead is { lat: number; lng: number } {
  return lead.lat != null && lead.lng != null;
}

/** Empreinte non réversible du lieu saisi : distingue deux tentatives sans recopier l'adresse dans l'historique. */
function locationFingerprint(lead: RawLocation): string {
  const text = [lead.addressRaw, lead.postcode, lead.city].map((part) => (part ?? "").trim().toLowerCase()).join("|");
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16);
}

export type LocateResult =
  | { ok: true; result: GeocodeResult; verdict: ZoneVerdict }
  | { ok: false; failure: GeocodeFailure };

/** Géocode un lieu saisi et applique les règles de fiabilité (fonction sans écriture en base). */
export async function locateReliably(geocoder: Geocoder, raw: RawLocation, area: ZoneArea): Promise<LocateResult> {
  const suppliedPostcode = cleanPostcode(raw.postcode) ?? extractPostcodeFromText(raw.addressRaw);
  if (!suppliedPostcode && !raw.city) return { ok: false, failure: "adresse_sans_commune" };

  const query: GeocodeQuery = { address: raw.addressRaw, postcode: raw.postcode, city: raw.city };
  const primary = await geocoder.geocode(query);
  if (!primary) return { ok: false, failure: "aucun_resultat" };
  const primaryVerdict = evaluateZone(primary, area);

  let reliable = suppliedPostcode !== null;
  if (suppliedPostcode && primary.postcode && primary.postcode !== suppliedPostcode) {
    // L'adresse trouvée n'est pas dans le code postal donné par le client.
    const byPostcode = await geocoder.geocode({ postcode: suppliedPostcode });
    if (byPostcode) {
      const postcodeVerdict = evaluateZone(byPostcode, area);
      if (postcodeVerdict.inZone !== primaryVerdict.inZone) return { ok: false, failure: "lieu_incoherent" };
      // Hors zone des deux côtés : c'est le code postal du client qui fait foi.
      if (!postcodeVerdict.inZone) return { ok: true, result: byPostcode, verdict: postcodeVerdict };
    } else {
      // Code postal inconnu du service : il ne confirme rien.
      reliable = false;
    }
  }

  if (!primaryVerdict.inZone && !reliable) return { ok: false, failure: "commune_a_confirmer" };
  return { ok: true, result: primary, verdict: primaryVerdict };
}

/**
 * Étape « géocodage ». Idempotente : une demande déjà géocodée renvoie `deja_fait`.
 *
 * - `absent` : aucun lieu sur la demande (rappeler après l'extraction, qui peut en trouver un
 *   dans le texte libre) ;
 * - `introuvable` : lieu saisi mais non géocodable de façon fiable (événement
 *   `geocodage_introuvable` avec le motif) ; « localisation » sera demandée au client ;
 * - `ok` : lieu enregistré sur la demande (adresse normalisée, coordonnées, distance au dépôt).
 * Une panne du service de géocodage est levée (`GeocodingError`) : l'orchestrateur rejoue l'étape.
 */
export async function geocodeLeadStep(
  deps: Pick<CollecteDeps, "db" | "geocoder">,
  leadId: string,
  /** Auteur inscrit à l'historique : l'agent 1 par défaut, « système » pour une saisie manuelle. */
  actor: { actorType: "agent" | "systeme"; actorId?: string } = COLLECTE_ACTOR,
): Promise<GeocodeStepResult> {
  const lead = await loadLead(deps.db, leadId);
  if (isGeocoded(lead)) return { status: "deja_fait" };
  if (!hasRawLocation(lead)) return { status: "absent" };

  const area = await getActiveServiceArea(deps.db);
  const located = await locateReliably(deps.geocoder, lead, area);
  if (!located.ok) {
    await recordLeadEventOnce(deps.db, {
      leadId: lead.id,
      type: COLLECTE_EVENT_TYPES.geocodageIntrouvable,
      ref: `${located.failure}:${locationFingerprint(lead)}`,
      data: { motif: located.failure },
      actorType: actor.actorType,
      actorId: actor.actorId ?? null,
    });
    return { status: "introuvable" };
  }

  const { result, verdict } = located;
  await updateLeadLocation(
    deps.db,
    lead.id,
    {
      addressLabel: result.label.slice(0, 500),
      postcode: result.postcode,
      city: result.city,
      citycode: result.citycode,
      lat: result.lat,
      lng: result.lng,
      distanceKm: verdict.distanceKm,
    },
    actor,
  );
  return { status: "ok" };
}
