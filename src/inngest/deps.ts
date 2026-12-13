import { NonRetriableError } from "inngest";
import type { CollecteDeps, CollecteEmittedEvent } from "@/agents/collecte";
import { getDb } from "@/db";
import { createAnthropicLlmClient, type LlmClient } from "@/lib/ai";
import { env } from "@/lib/env";
import { createGeoplateformeGeocoder } from "@/lib/geo";
import { createBrevoSmsProvider, createResendEmailProvider, createSmtpEmailProvider } from "@/lib/messaging";
import { createMetaGraphClient, type MetaGraphClient } from "@/lib/meta";
import { createTelegramClient, createWhatsAppClient, type WhatsAppClient } from "@/lib/notify";
import { captureError } from "@/lib/observability";
import { createQuoteAttachmentResolver } from "@/lib/quotes/send";
import { complementRequested, inngest, leadQualified, leadReceived } from "./client";

/**
 * Dépendances réelles des fonctions Inngest, construites à chaque exécution.
 *
 * Rien n'est lu ni ouvert à l'import de ce module : la base (`DATABASE_URL`) est ouverte à la
 * première exécution, et chaque clé de fournisseur n'est lue qu'au moment où elle sert. Une clé
 * absente ne fait échouer que l'étape qui en a besoin, avec un message clair ; en mode
 * simulation, aucune clé d'envoi (Resend, Brevo) n'est nécessaire.
 */

export type RuntimeDeps = CollecteDeps & { graph: MetaGraphClient; whatsapp: WhatsAppClient };

/** Événement de l'agent 1 → événement Inngest typé, avec son identifiant déterministe. */
export function toInngestEvent(event: CollecteEmittedEvent) {
  const data = { leadId: event.leadId };
  switch (event.type) {
    case "lead_recu":
      return leadReceived.create(data, { id: event.id });
    case "complement_demande":
      return complementRequested.create(data, { id: event.id });
    case "lead_qualifie":
      return leadQualified.create(data, { id: event.id });
  }
}

/**
 * Émission depuis l'intérieur d'une étape (`inngest.send`, et non `step.sendEvent` : une étape
 * ne peut pas en contenir une autre). L'agent écrit d'abord en base, émet, puis pose son
 * marqueur d'achèvement ; si l'étape est rejouée, l'identifiant déterministe fait dédoublonner
 * l'événement par Inngest.
 */
export async function emitCollecteEvent(event: CollecteEmittedEvent): Promise<void> {
  await inngest.send(toInngestEvent(event));
}

/** Client Claude créé au premier appel : la clé n'est exigée que par l'étape d'extraction. */
export function createLazyLlmClient(create: () => LlmClient = createAnthropicLlmClient): LlmClient {
  let client: LlmClient | undefined;
  const get = (): LlmClient => {
    if (!client) {
      if (!env().ANTHROPIC_API_KEY) {
        // Rejouer n'y changerait rien : la demande passe à un humain (onFailure).
        throw new NonRetriableError(
          "Clé ANTHROPIC_API_KEY absente : extraction IA impossible. Ajoutez-la puis relancez la demande depuis sa fiche.",
        );
      }
      client = create();
    }
    return client;
  };
  return {
    async complete(request) {
      return get().complete(request);
    },
    async searchWeb(request) {
      const c = get();
      if (!c.searchWeb) throw new NonRetriableError("Ce client IA ne fait pas de recherche sur internet.");
      return c.searchWeb(request);
    },
  };
}

export function createRuntimeDeps(): RuntimeDeps {
  const db = getDb();
  const now = () => new Date();
  return {
    db,
    now,
    llm: createLazyLlmClient(),
    geocoder: createGeoplateformeGeocoder(),
    // Pièces jointes : PDF du devis pour un email `devis_envoi` validé dans la file « À valider ».
    // Prospection B2B : boîte de la société chez IONOS (SMTP), jamais Resend.
    messaging: {
      db,
      email: createResendEmailProvider(),
      sms: createBrevoSmsProvider(),
      prospectionEmail: createSmtpEmailProvider(),
      now,
      attachmentsFor: createQuoteAttachmentResolver(db),
    },
    telegram: createTelegramClient(),
    // Alertes internes (API officielle de Meta) ; sans jeton, `configured` est faux : rien ne part.
    whatsapp: createWhatsAppClient(),
    graph: createMetaGraphClient(),
    appUrl: env().APP_URL,
    emit: emitCollecteEvent,
    reportError: (err, context) => captureError(err, context),
  };
}
