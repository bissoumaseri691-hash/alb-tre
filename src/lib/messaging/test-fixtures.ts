/**
 * Données de test de lib/messaging (utilisées uniquement par les tests Vitest).
 */
import { contacts, leads, templates, type Contact, type Lead, type Template } from "@/db/schema";
import type { Db } from "@/db/types";
import { __resetEnvForTests } from "@/lib/env";
import { normalizeEmail, normalizePhone } from "@/lib/crm/normalize";
import type { SendMode, SendModeResolver } from "./send";

export const TEST_SIGNING_SECRET = "secret-de-test-pour-signer-les-liens-0123456789";
export const TEST_OPT_OUT_PEPPER = "poivre-de-test-0123456789";

/** Variables d'environnement nécessaires aux tests (à appeler après vi.stubEnv). */
export function testEnvValues(): Record<string, string> {
  return {
    APP_ENV: "test",
    APP_URL: "https://app.exemple.fr",
    TOKEN_SIGNING_SECRET: TEST_SIGNING_SECRET,
    OPT_OUT_PEPPER: TEST_OPT_OUT_PEPPER,
  };
}

export function resetEnvCache(): void {
  __resetEnvForTests();
}

export async function insertContact(db: Db, overrides: Partial<typeof contacts.$inferInsert> = {}): Promise<Contact> {
  const email = overrides.email === undefined ? "marie.durand@exemple.fr" : overrides.email;
  const phone = overrides.phone === undefined ? "06 12 34 56 78" : overrides.phone;
  const [row] = await db
    .insert(contacts)
    .values({
      type: "particulier",
      firstName: "Marie",
      lastName: "Durand",
      email,
      emailNormalized: normalizeEmail(email),
      phone,
      phoneE164: normalizePhone(phone),
      consentAt: new Date("2026-11-01T10:00:00Z"),
      consentText: "J'accepte d'être recontacté…",
      consentChannel: "meta_form",
      ...overrides,
    })
    .returning();
  return row;
}

let leadCounter = 0;

export async function insertLead(db: Db, contactId: string, overrides: Partial<typeof leads.$inferInsert> = {}): Promise<Lead> {
  leadCounter += 1;
  const [row] = await db
    .insert(leads)
    .values({
      contactId,
      source: "meta_lead_ads",
      sourceRef: `ref-${Date.now()}-${leadCounter}`,
      service: "fin_de_bail",
      ...overrides,
    })
    .returning();
  return row;
}

export async function insertTemplate(
  db: Db,
  overrides: Partial<typeof templates.$inferInsert> & Pick<typeof templates.$inferInsert, "key" | "channel">,
): Promise<Template> {
  const [row] = await db
    .insert(templates)
    .values({
      subject: overrides.channel === "email" ? "Votre demande – {{nom_societe}}" : null,
      body: "Assistant automatique de {{nom_societe}} : bonjour {{prenom}}, merci pour votre demande ({{service}}).",
      variables: ["prenom", "nom_societe", "service", "lien_formulaire", "telephone_societe", "lien_desinscription"],
      approvedAt: new Date("2026-10-01T00:00:00Z"),
      ...overrides,
    })
    .returning();
  return row;
}

/** Résolveur de mode d'envoi contrôlable (au lieu de lib/agents). */
export function fixedSendMode(mode: Partial<SendMode> = {}): SendModeResolver & { calls: number } {
  const resolver = Object.assign(
    async () => {
      resolver.calls += 1;
      return { simulation: false, canRun: true, ...mode };
    },
    { calls: 0 },
  );
  return resolver;
}
