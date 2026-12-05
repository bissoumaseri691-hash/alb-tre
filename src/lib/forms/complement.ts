/**
 * Mini-formulaire de complément (/completer/<jeton>) — logique serveur, sans dépendance à Next.js.
 *
 * Le lien est envoyé par l'agent 1 quand une demande est « à compléter » : jeton signé
 * `{ p: "complement", l: <id de la demande> }`, valable `collecte.validiteLienComplementJours`.
 * Le formulaire ne montre QUE les informations manquantes (`leads.missing_fields`), préremplies
 * avec ce qui est déjà connu. À l'envoi : fiche mise à jour, `complement_received_at` posé,
 * événement « complément reçu » écrit en base, PUIS événement Inngest émis (réévaluation par
 * l'agent 1, sans nouvel appel IA).
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { leads, type Lead } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { LEAD_EVENT_TYPES, recordLeadEvent, updateLeadDetails, type LeadDetailsPatch } from "@/lib/crm";
import { withTransaction } from "@/lib/crm/utils";
import { QUOTE_FIELDS, SERVICES, isServiceKey, type QuoteField } from "@/lib/domain";
import { verifySignedToken } from "@/lib/messaging/tokens";
import {
  FIELD_MESSAGES,
  collectFieldErrors,
  optionalField,
  parseDateFlex,
  parseDesiredDateValue,
  parseFloorValue,
  parseLine,
  parsePostcode,
  parseQuantityValue,
  parseServiceChoice,
  parseSoilingLevel,
  parseSurface,
  parseYesNo,
  rawField,
} from "./fields";
import {
  COMPLEMENT_FIELDS,
  DATE_FLEX_LABELS,
  NO_VALUE,
  SERVICE_DEPENDENT_FIELDS,
  YES_VALUE,
  isCatalogService,
  isComplementField,
  planComplementFields,
  type ComplementFieldErrors,
  type ComplementPlan,
  type ComplementValues,
  type ComplementView,
  type ServiceDependentField,
} from "./shared";

/** Auteur des modifications faites par le client lui-même via le lien. */
export const COMPLEMENT_ACTOR = { actorType: "systeme", actorId: "formulaire_complement" } as const;

// ---------------------------------------------------------------------------
// Lien signé
// ---------------------------------------------------------------------------

const ComplementTokenSchema = z.object({ p: z.literal("complement"), l: z.uuid() });

/** Identifiant de la demande si le lien est intact et non expiré, sinon null. */
export function readComplementToken(token: string | null | undefined, now: Date): string | null {
  const payload = ComplementTokenSchema.safeParse(verifySignedToken(token ?? "", now));
  return payload.success ? payload.data.l : null;
}

// ---------------------------------------------------------------------------
// Ce que le formulaire demande
// ---------------------------------------------------------------------------

function isQuoteField(value: string): value is QuoteField {
  return (QUOTE_FIELDS as readonly string[]).includes(value);
}

function hasServiceDependentValue(lead: Lead, field: ServiceDependentField): boolean {
  switch (field) {
    case "surface_m2":
      return lead.surfaceM2 !== null;
    case "quantite":
      return lead.quantity !== null;
    case "niveau_salissure":
      return lead.soilingLevel !== null;
  }
}

/** Nombre décimal affiché à la française (« 45,5 »). */
function frenchNumber(value: number): string {
  return String(value).replace(".", ",");
}

/**
 * Vue du mini-formulaire pour une demande « à compléter ». Seuls les champs susceptibles d'être
 * affichés sont préremplis : le lien peut être transféré, il n'expose rien d'autre.
 */
export function buildComplementView(lead: Lead): ComplementView {
  const missing = QUOTE_FIELDS.filter((field) => lead.missingFields.filter(isQuoteField).includes(field));
  const serviceDependent = missing.includes("service")
    ? SERVICE_DEPENDENT_FIELDS.filter((field) => !hasServiceDependentValue(lead, field))
    : [];
  const asked = new Set<QuoteField>([...missing, ...serviceDependent]);

  const values: ComplementValues = {};
  if (asked.has("service") && lead.service && isServiceKey(lead.service)) values.service = lead.service;
  if (asked.has("localisation")) {
    if (lead.addressRaw) values.address = lead.addressRaw;
    if (lead.postcode) values.postcode = lead.postcode;
    if (lead.city) values.city = lead.city;
  }
  if (asked.has("surface_m2") && lead.surfaceM2 !== null) values.surfaceM2 = frenchNumber(lead.surfaceM2);
  if (asked.has("quantite") && lead.quantity !== null) values.quantity = String(lead.quantity);
  if (asked.has("niveau_salissure") && lead.soilingLevel) values.soilingLevel = lead.soilingLevel;
  if (asked.has("date_souhaitee") && lead.desiredDate) values.desiredDate = lead.desiredDate;
  if (asked.has("etage_ascenseur")) {
    if (lead.floor !== null) values.floor = String(lead.floor);
    if (lead.hasElevator !== null) values.hasElevator = lead.hasElevator ? YES_VALUE : NO_VALUE;
  }

  return {
    missing,
    serviceDependent,
    values,
    serviceLabel: lead.service && isServiceKey(lead.service) ? SERVICES[lead.service].label : null,
    desiredDateText: lead.desiredDateText,
  };
}

export type ComplementPage =
  | { kind: "lien_invalide" }
  | { kind: "deja_complete" }
  | { kind: "formulaire"; leadId: string; view: ComplementView };

async function findLead(db: DbOrTx, leadId: string): Promise<Lead | null> {
  const rows = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
  return rows[0] ?? null;
}

/** Ce que la page affiche pour un lien donné. */
export async function loadComplementPage(db: DbOrTx, token: string, now: Date): Promise<ComplementPage> {
  const leadId = readComplementToken(token, now);
  if (!leadId) return { kind: "lien_invalide" };
  const lead = await findLead(db, leadId);
  if (!lead) return { kind: "lien_invalide" };
  if (lead.status !== "a_completer") return { kind: "deja_complete" };
  const view = buildComplementView(lead);
  if (view.missing.length === 0) return { kind: "deja_complete" };
  return { kind: "formulaire", leadId, view };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** Format de chaque champ (un champ vide est accepté ici ; l'obligation est vérifiée à part). */
function complementFormatSchema(now: Date) {
  return z.object({
    service: optionalField(parseServiceChoice),
    address: optionalField(parseLine(300, FIELD_MESSAGES.addressTooLong)),
    postcode: optionalField(parsePostcode),
    city: optionalField(parseLine(100, FIELD_MESSAGES.cityTooLong)),
    surfaceM2: optionalField(parseSurface),
    quantity: optionalField(parseQuantityValue),
    soilingLevel: optionalField(parseSoilingLevel),
    desiredDate: optionalField(parseDesiredDateValue(now)),
    desiredDateFlex: optionalField(parseDateFlex),
    floor: optionalField(parseFloorValue),
    hasElevator: optionalField(parseYesNo),
  });
}

type ComplementData = z.output<ReturnType<typeof complementFormatSchema>>;

/** Informations obligatoires selon le plan (sur les valeurs brutes). */
function complementRequiredSchema(plan: ComplementPlan) {
  const raw = Object.fromEntries(COMPLEMENT_FIELDS.map((field) => [field, rawField()])) as Record<
    (typeof COMPLEMENT_FIELDS)[number],
    ReturnType<typeof rawField>
  >;
  return z.object(raw).superRefine((v, ctx) => {
    const empty = (field: keyof typeof v) => v[field].trim() === "";
    const missing = (field: keyof typeof v, message: string) => ctx.addIssue({ code: "custom", path: [field], message });
    for (const field of plan.required) {
      switch (field) {
        case "service":
          if (empty("service")) missing("service", FIELD_MESSAGES.serviceMissing);
          break;
        case "localisation":
          if (empty("postcode")) missing("postcode", FIELD_MESSAGES.postcodeMissing);
          break;
        case "surface_m2":
          if (empty("surfaceM2")) missing("surfaceM2", FIELD_MESSAGES.surfaceMissing);
          break;
        case "quantite":
          if (empty("quantity")) missing("quantity", FIELD_MESSAGES.quantityMissing);
          break;
        case "niveau_salissure":
          if (empty("soilingLevel")) missing("soilingLevel", FIELD_MESSAGES.soilingMissing);
          break;
        case "date_souhaitee":
          if (empty("desiredDate") && empty("desiredDateFlex")) missing("desiredDate", FIELD_MESSAGES.dateMissing);
          break;
        case "etage_ascenseur": {
          if (empty("floor")) {
            missing("floor", FIELD_MESSAGES.floorMissing);
            break;
          }
          // L'ascenseur n'est demandé qu'au-dessus du rez-de-chaussée.
          const floor = parseFloorValue(v.floor.trim());
          if (typeof floor === "number" && floor > 0 && empty("hasElevator")) {
            missing("hasElevator", FIELD_MESSAGES.elevatorMissing);
          }
          break;
        }
      }
    }
  });
}

export type ComplementParseResult =
  | { ok: true; patch: LeadDetailsPatch; fields: QuoteField[]; serviceUnknown: boolean }
  | { ok: false; fieldErrors: ComplementFieldErrors };

/** Correctif de la fiche, limité aux informations affichées (une valeur ajoutée à la main est ignorée). */
function toPatch(plan: ComplementPlan, d: ComplementData): LeadDetailsPatch {
  const patch: LeadDetailsPatch = {};
  for (const field of plan.shown) {
    switch (field) {
      case "service":
        if (isCatalogService(d.service)) patch.service = d.service;
        break;
      case "localisation":
        patch.addressRaw = d.address ?? null;
        patch.postcode = d.postcode ?? null;
        patch.city = d.city ?? null;
        break;
      case "surface_m2":
        if (d.surfaceM2 !== undefined) patch.surfaceM2 = d.surfaceM2;
        break;
      case "quantite":
        if (d.quantity !== undefined) patch.quantity = d.quantity;
        break;
      case "niveau_salissure":
        if (d.soilingLevel !== undefined) patch.soilingLevel = d.soilingLevel;
        break;
      case "date_souhaitee":
        if (d.desiredDate !== undefined) {
          patch.desiredDate = d.desiredDate;
          patch.desiredDateText = null;
        } else if (d.desiredDateFlex !== undefined) {
          patch.desiredDate = null;
          patch.desiredDateText = DATE_FLEX_LABELS[d.desiredDateFlex];
        }
        break;
      case "etage_ascenseur":
        if (d.floor !== undefined) {
          patch.floor = d.floor;
          patch.hasElevator = d.floor > 0 ? (d.hasElevator ?? null) : null;
        }
        break;
    }
  }
  return patch;
}

export function parseComplement(
  view: Pick<ComplementView, "missing" | "serviceDependent">,
  values: ComplementValues,
  now: Date,
): ComplementParseResult {
  const plan = planComplementFields(view, values.service?.trim());
  const format = complementFormatSchema(now).safeParse(values);
  const required = complementRequiredSchema(plan).safeParse(values);
  if (!format.success || !required.success) {
    return { ok: false, fieldErrors: collectFieldErrors([required, format], isComplementField) };
  }
  return {
    ok: true,
    patch: toPatch(plan, format.data),
    fields: plan.shown,
    serviceUnknown: plan.shown.includes("service") && !isCatalogService(format.data.service),
  };
}

/** Lit les champs d'un envoi (FormData) : seules les chaînes sont retenues, bornées. */
export function readComplementValues(get: (name: string) => unknown): ComplementValues {
  const values: ComplementValues = {};
  for (const field of COMPLEMENT_FIELDS) {
    const value = get(field);
    if (typeof value === "string") values[field] = value.slice(0, 1000);
  }
  return values;
}

// ---------------------------------------------------------------------------
// Envoi
// ---------------------------------------------------------------------------

export const COMPLEMENT_MESSAGES = {
  fix: "Certaines informations sont à corriger : voir les messages sous chaque champ.",
  technical:
    "Vos informations n'ont pas pu être enregistrées à cause d'un problème technique. Réessayez dans quelques minutes ou appelez-nous.",
} as const;

export type ComplementDeps = {
  db: DbOrTx;
  now: () => Date;
  /** Émet « complément reçu » (Inngest `complementReceived`) avec un identifiant propre à cet envoi. */
  emitComplementReceived: (leadId: string, eventId: string) => Promise<void>;
  reportError: (error: unknown, context: Record<string, string>) => void;
};

export type ComplementInput = { token: string; values: ComplementValues };

export type ComplementSubmitResult =
  | { ok: true; leadId: string }
  | { ok: false; kind: "lien_invalide" | "deja_complete" }
  | { ok: false; kind: "erreurs"; message: string; fieldErrors: ComplementFieldErrors }
  | { ok: false; kind: "technique"; message: string };

class AlreadyCompleted extends Error {}

export async function submitComplement(deps: ComplementDeps, input: ComplementInput): Promise<ComplementSubmitResult> {
  const now = deps.now();
  try {
    const page = await loadComplementPage(deps.db, input.token, now);
    if (page.kind !== "formulaire") return { ok: false, kind: page.kind };

    const parsed = parseComplement(page.view, input.values, now);
    if (!parsed.ok) {
      return { ok: false, kind: "erreurs", message: COMPLEMENT_MESSAGES.fix, fieldErrors: parsed.fieldErrors };
    }

    const { leadId } = page;
    try {
      await withTransaction(deps.db, async (tx) => {
        // Verrou : deux envois simultanés, ou une personne qui change le statut en même temps.
        const [current] = await tx
          .select({ status: leads.status })
          .from(leads)
          .where(eq(leads.id, leadId))
          .limit(1)
          .for("update");
        if (current?.status !== "a_completer") throw new AlreadyCompleted();

        if (Object.keys(parsed.patch).length > 0) await updateLeadDetails(tx, leadId, parsed.patch, COMPLEMENT_ACTOR);
        await tx
          .update(leads)
          .set({ complementReceivedAt: now })
          .where(and(eq(leads.id, leadId), eq(leads.status, "a_completer")));
        await recordLeadEvent(tx, {
          leadId,
          type: LEAD_EVENT_TYPES.complementRecu,
          // Noms des informations seulement, jamais leurs valeurs.
          data: { champs: parsed.fields, ...(parsed.serviceUnknown ? { prestationInconnue: true } : {}) },
          ...COMPLEMENT_ACTOR,
        });
      });
    } catch (err) {
      if (err instanceof AlreadyCompleted) return { ok: false, kind: "deja_complete" };
      throw err;
    }

    try {
      await deps.emitComplementReceived(leadId, `complement-recu-${leadId}-${now.getTime()}`);
    } catch (err) {
      // Le complément est en base ; l'historique le montre à l'équipe.
      deps.reportError(err, { source: "formulaire-complement", etape: "emission-evenement" });
    }
    return { ok: true, leadId };
  } catch (err) {
    deps.reportError(err, { source: "formulaire-complement", etape: "enregistrement" });
    return { ok: false, kind: "technique", message: COMPLEMENT_MESSAGES.technical };
  }
}
