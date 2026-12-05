import { eq } from "drizzle-orm";
import { z } from "zod";
import { contacts, leads, type NewLead } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { ACTOR_TYPES, type ActorType } from "@/lib/domain";
import { LocationSchema, updateContactLocation, type ContactLocation } from "./contacts";
import { LeadNotFoundError } from "./errors";
import { LEAD_EVENT_TYPES, recordLeadEvent } from "./events";
import { isUuid, parseOrThrow, round2, withTransaction } from "./utils";

/**
 * Lieu d'intervention d'une DEMANDE.
 *
 * Un même contact (syndic, marchand de biens, artisan) peut demander des nettoyages sur
 * plusieurs sites : le contrôle de zone et la distance se lisent sur la demande
 * (`leads.address_raw`, `postcode`, `city`, puis `address_label`, `citycode`, `lat`, `lng`,
 * `distance_km` après géocodage). La fiche contact ne garde que la dernière adresse connue.
 */

/** Résultat d'un géocodage, enregistré sur la demande. */
export type LeadLocation = ContactLocation;

/** Champs issus du géocodage : remis à vide quand le lieu saisi change (voir updateLeadDetails). */
export const GEOCODED_LEAD_KEYS = ["addressLabel", "citycode", "lat", "lng", "distanceKm"] as const;

/** Lieu tel que saisi (client ou personne) : toute modification impose un nouveau géocodage. */
export const RAW_LOCATION_LEAD_KEYS = ["addressRaw", "postcode", "city"] as const;

const ActorSchema = z.object({ actorType: z.enum(ACTOR_TYPES), actorId: z.string().max(100).nullish() });

/**
 * Enregistre le lieu géocodé d'une demande : adresse normalisée (BAN), code INSEE, coordonnées
 * et distance au dépôt. Le code postal et la ville saisis ne sont remplacés que par une valeur
 * non vide.
 *
 * - Le lieu est recopié sur la fiche contact (dernière adresse connue), adresse saisie comprise.
 * - Événement `geocode` { distanceKm, citycode } : jamais l'adresse complète dans l'historique.
 * - Idempotent : rejouée avec le même résultat (étape Inngest reprise), la fonction n'écrit rien.
 *
 * `actor` : auteur de l'événement (par défaut le système ; l'agent passe sa clé).
 */
export async function updateLeadLocation(
  db: DbOrTx,
  leadId: string,
  loc: LeadLocation,
  actor: { actorType: ActorType; actorId?: string | null } = { actorType: "systeme" },
): Promise<void> {
  if (!isUuid(leadId)) throw new LeadNotFoundError(leadId);
  const data = parseOrThrow(LocationSchema, loc, "Localisation");
  const who = parseOrThrow(ActorSchema, actor, "Auteur");

  await withTransaction(db, async (tx) => {
    const [current] = await tx
      .select({
        contactId: leads.contactId,
        addressRaw: leads.addressRaw,
        addressLabel: leads.addressLabel,
        postcode: leads.postcode,
        city: leads.city,
        citycode: leads.citycode,
        lat: leads.lat,
        lng: leads.lng,
        distanceKm: leads.distanceKm,
      })
      .from(leads)
      .where(eq(leads.id, leadId))
      .limit(1)
      .for("update");
    if (!current) throw new LeadNotFoundError(leadId);

    const next = {
      addressLabel: data.addressLabel || null,
      postcode: data.postcode || current.postcode,
      city: data.city || current.city,
      citycode: data.citycode || null,
      lat: data.lat,
      lng: data.lng,
      distanceKm: round2(data.distanceKm),
    } satisfies Partial<NewLead>;

    const unchanged = (Object.keys(next) as Array<keyof typeof next>).every((key) => current[key] === next[key]);
    if (unchanged) return;

    await tx.update(leads).set(next).where(eq(leads.id, leadId));

    // Dernière adresse connue du contact : même lieu que la demande qui vient d'être localisée.
    await updateContactLocation(tx, current.contactId, data);
    if (current.addressRaw) {
      await tx.update(contacts).set({ addressRaw: current.addressRaw }).where(eq(contacts.id, current.contactId));
    }

    await recordLeadEvent(tx, {
      leadId,
      type: LEAD_EVENT_TYPES.geocode,
      // Ni adresse ni coordonnées dans l'historique : distance et commune suffisent.
      data: { distanceKm: next.distanceKm, citycode: next.citycode },
      actorType: who.actorType,
      actorId: who.actorId ?? null,
    });
  });
}
