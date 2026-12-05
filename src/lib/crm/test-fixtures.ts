/**
 * Données de test du CRM (utilisées uniquement par les tests Vitest).
 * Personnes et coordonnées fictives.
 */
import { contacts, leads, users, type Contact, type Lead, type NewLead } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import type { IncomingLead } from "./types";

let counter = 0;

/** Référence source unique par appel (simule un identifiant Meta à 16 chiffres). */
export function nextSourceRef(): string {
  counter += 1;
  return `1${String(Date.now()).slice(-9)}${String(counter).padStart(6, "0")}`;
}

export function makeIncomingLead(overrides: Partial<IncomingLead> = {}): IncomingLead {
  const receivedAt = overrides.receivedAt ?? new Date("2026-11-09T10:00:00Z");
  return {
    source: "meta_lead_ads",
    sourceRef: nextSourceRef(),
    receivedAt,
    contact: {
      fullName: "Camille Martin",
      email: "Camille.Martin@Exemple.fr",
      phone: "06 12 34 56 78",
      postcode: "77000",
      city: "Melun",
    },
    consent: {
      text: "J'accepte d'être recontacté par Nettoyage Test par téléphone, SMS ou email au sujet de ma demande",
      channel: "meta_form",
      at: receivedAt,
    },
    answers: { service: "fin_de_bail", surface: "45", code_postal: "77000" },
    known: { service: "fin_de_bail", surfaceM2: 45 },
    message: null,
    photos: [],
    meta: { pageId: "111", formId: "222", campaignId: "333", adsetId: "444", adId: "555" },
    ...overrides,
  };
}

let emailCounter = 0;

/** Contact minimal inséré directement en base. */
export async function insertContact(db: DbOrTx, values: Partial<typeof contacts.$inferInsert> = {}): Promise<Contact> {
  const [row] = await db
    .insert(contacts)
    .values({ firstName: "Test", ...values })
    .returning();
  return row;
}

/** Demande insérée directement en base, dans le statut voulu (pour tester les transitions). */
export async function insertLead(db: DbOrTx, values: Partial<NewLead> & { contactId?: string } = {}): Promise<Lead> {
  const contactId = values.contactId ?? (await insertContact(db)).id;
  const [row] = await db
    .insert(leads)
    .values({ source: "site", sourceRef: nextSourceRef(), ...values, contactId })
    .returning();
  return row;
}

export async function insertUser(db: DbOrTx, values: Partial<typeof users.$inferInsert> = {}) {
  emailCounter += 1;
  const [row] = await db
    .insert(users)
    .values({ id: crypto.randomUUID(), email: `employe${emailCounter}@exemple.fr`, ...values })
    .returning();
  return row;
}
