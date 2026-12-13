import { eq } from "drizzle-orm";
import { contacts, leads, type Contact, type Lead } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { callStructured } from "@/lib/ai";
import { recordLeadEvent, updateLeadDetails, type LeadDetailsPatch } from "@/lib/crm";
import { cleanText } from "@/lib/crm/utils";
import { isServiceKey } from "@/lib/domain";
import { cleanPostcode } from "@/lib/geo";
import { getSetting } from "@/lib/settings";
import { loadLeadContext } from "./context";
import { reportAgentBlocked } from "./control";
import { COLLECTE_EVENT_TYPES, hasLeadEvent, leadPath, notifyOwnersOnce, recordLeadEventOnce } from "./journal";
import { buildExtractionInput } from "./minimize";
import { PROMPT_VERSION, buildExtractionSystemPrompt, buildExtractionUserContent } from "./prompt";
import { ExtractionSchema, parseStoredExtraction, type Extraction } from "./schema";
import { COLLECTE_ACTOR, COLLECTE_AGENT, type CollecteDeps, type ExtractStepResult, type NotifyingDeps } from "./types";

/**
 * Extraction IA (SPEC « Agent 1 », étape 3) et fusion avec la fiche.
 *
 * - L'entrée envoyée au modèle est minimisée (voir minimize.ts) ; c'est elle qui est journalisée.
 * - `callStructured` applique les coupe-circuits, impose le schéma, rejoue une fois une sortie
 *   invalide et journalise chaque tentative dans `agent_runs`.
 * - Fusion : les champs fournis par le formulaire (déjà sur la demande) sont prioritaires ;
 *   l'IA ne remplit que ce qui est vide.
 * - Sortie invalide deux fois : la demande reste « nouveau », un humain est prévenu.
 */

type MergeLead = Pick<
  Lead,
  | "service"
  | "surfaceM2"
  | "rooms"
  | "quantity"
  | "soilingLevel"
  | "desiredDate"
  | "desiredDateText"
  | "floor"
  | "hasElevator"
  | "addressRaw"
  | "postcode"
  | "city"
>;

/** Lieu lu dans le texte libre, nettoyé ; null s'il ne permet pas de situer la demande. */
export function locationFromExtraction(
  localisation: Extraction["localisation"],
): { addressRaw: string | null; postcode: string | null; city: string | null } | null {
  const postcode = cleanPostcode(localisation.codePostal);
  const city = cleanText(localisation.ville, 100);
  // Une rue sans commune ni code postal ne situe rien (homonymes dans toute la France).
  if (!postcode && !city) return null;
  return { addressRaw: cleanText(localisation.adresse, 500), postcode, city };
}

/**
 * Champs de la fiche à compléter à partir de l'extraction (fonction pure).
 * Règle : le formulaire prime ; l'IA ne remplit que les champs encore vides. Le lieu n'est repris
 * de l'extraction que si la demande n'en porte aucun (adresse, code postal et ville tous vides).
 */
export function mergeExtraction(lead: MergeLead, extraction: Extraction): LeadDetailsPatch {
  const patch: LeadDetailsPatch = {};
  if (lead.service == null && isServiceKey(extraction.service)) patch.service = extraction.service;
  if (lead.surfaceM2 == null && extraction.surfaceM2 != null) patch.surfaceM2 = extraction.surfaceM2;
  if (lead.rooms == null && extraction.nombrePieces != null) patch.rooms = extraction.nombrePieces;
  if (lead.quantity == null && extraction.quantite != null) patch.quantity = extraction.quantite;
  if (lead.soilingLevel == null && extraction.niveauSalissure != null) patch.soilingLevel = extraction.niveauSalissure;
  if (lead.desiredDate == null && extraction.dateSouhaitee != null) patch.desiredDate = extraction.dateSouhaitee;
  if (lead.desiredDateText == null) {
    const text = cleanText(extraction.dateSouhaiteeTexte, 200);
    if (text) patch.desiredDateText = text;
  }
  if (lead.floor == null && extraction.etage != null) patch.floor = extraction.etage;
  if (lead.hasElevator == null && extraction.ascenseur != null) patch.hasElevator = extraction.ascenseur;

  if (!lead.addressRaw && !lead.postcode && !lead.city) {
    const location = locationFromExtraction(extraction.localisation);
    if (location) {
      if (location.addressRaw) patch.addressRaw = location.addressRaw;
      if (location.postcode) patch.postcode = location.postcode;
      if (location.city) patch.city = location.city;
    }
  }
  return patch;
}

/**
 * Passe le contact en « pro » quand la demande vient clairement d'une société : l'extraction le
 * dit ET donne un nom de société. Un contact n'est jamais rétrogradé automatiquement.
 */
async function markContactAsCompany(db: DbOrTx, contact: Contact, extraction: Extraction): Promise<boolean> {
  const companyName = cleanText(extraction.nomSociete, 200);
  if (extraction.typeClient !== "pro" || !companyName) return false;
  const patch: Partial<typeof contacts.$inferInsert> = {};
  if (contact.type !== "pro") patch.type = "pro";
  if (!contact.companyName) patch.companyName = companyName;
  if (Object.keys(patch).length === 0) return false;
  await db.update(contacts).set(patch).where(eq(contacts.id, contact.id));
  return true;
}

/** Sortie IA invalide après rejeu : l'historique le dit et un humain est prévenu (une seule fois). */
async function reportInvalidOutput(
  deps: NotifyingDeps,
  ctx: { lead: Pick<Lead, "id" | "service">; contact: Pick<Contact, "firstName"> },
  runId: string | undefined,
): Promise<void> {
  await recordLeadEventOnce(deps.db, {
    leadId: ctx.lead.id,
    type: COLLECTE_EVENT_TYPES.sortieIaInvalide,
    ref: "extraction",
    data: { etape: "extraction", ...(runId ? { runId } : {}) },
  });
  await notifyOwnersOnce(deps, {
    leadId: ctx.lead.id,
    ref: "sortie_ia_invalide:extraction",
    notification: {
      kind: "sortie_ia_invalide",
      firstName: ctx.contact.firstName,
      service: ctx.lead.service,
      path: leadPath(ctx.lead.id),
    },
  });
}

/**
 * Étape « extraction » : un appel IA au plus par demande.
 *
 * - `deja_fait` : extraction déjà enregistrée, ou demande qui n'est plus « nouveau » (aucun appel) ;
 * - `ok` : extraction validée, enregistrée dans `leads.extracted` et fusionnée avec la fiche ;
 * - `sortie_invalide` : deux sorties invalides ; la demande reste « nouveau », un humain est
 *   prévenu. Rejouée, l'étape ne rappelle pas le modèle ;
 * - `agent_arrete` / `plafond_ia_atteint` : aucun appel ; la demande reste « nouveau ».
 * Une erreur d'API (429, 5xx, réseau) est levée : l'orchestrateur rejoue l'étape.
 */
export async function extractLeadStep(
  deps: Pick<CollecteDeps, "db" | "llm" | "telegram" | "whatsapp" | "appUrl" | "now" | "reportError">,
  leadId: string,
): Promise<ExtractStepResult> {
  const { db } = deps;
  const ctx = await loadLeadContext(db, leadId);
  const { lead, contact } = ctx;

  if (lead.status !== "nouveau" || parseStoredExtraction(lead.extracted)) return { status: "deja_fait" };
  if (await hasLeadEvent(db, lead.id, COLLECTE_EVENT_TYPES.sortieIaInvalide, "extraction")) {
    return { status: "sortie_invalide" };
  }

  const [ia, collecte, horaires] = await Promise.all([
    getSetting(db, "ia"),
    getSetting(db, "collecte"),
    getSetting(db, "horaires"),
  ]);
  const input = buildExtractionInput({
    lead,
    contact,
    metaMapping: collecte.correspondanceFormulaireMeta,
    timezone: horaires.fuseau,
  });

  const result = await callStructured(
    { db, llm: deps.llm, now: deps.now },
    {
      agent: COLLECTE_AGENT,
      step: "extraction",
      leadId: lead.id,
      model: ia.modeleTri,
      system: buildExtractionSystemPrompt(collecte.prestationsProposees),
      userContent: buildExtractionUserContent(input),
      schema: ExtractionSchema,
      effort: "low",
      logInput: input,
    },
  );

  if (!result.ok) {
    if (result.reason === "sortie_invalide") {
      await reportInvalidOutput(deps, ctx, result.runId);
      return { status: "sortie_invalide" };
    }
    await reportAgentBlocked(deps, ctx, result.reason, result.message);
    return { status: result.reason };
  }

  const extraction = result.data;
  await db.transaction(async (tx) => {
    // Relecture sous verrou : une personne a pu compléter la fiche pendant l'appel au modèle.
    const [fresh] = await tx.select().from(leads).where(eq(leads.id, lead.id)).limit(1).for("update");
    const patch = mergeExtraction(fresh ?? lead, extraction);
    const becamePro = await markContactAsCompany(tx, contact, extraction);
    await updateLeadDetails(tx, lead.id, { ...patch, extracted: extraction }, COLLECTE_ACTOR);
    await recordLeadEvent(tx, {
      leadId: lead.id,
      type: COLLECTE_EVENT_TYPES.extrait,
      data: {
        runId: result.runId,
        tentatives: result.attempts,
        promptVersion: PROMPT_VERSION,
        intention: extraction.intention,
        service: extraction.service,
        champsRemplis: Object.keys(patch),
        ...(becamePro ? { contactPro: true } : {}),
      },
      ...COLLECTE_ACTOR,
    });
  });
  return { status: "ok" };
}
