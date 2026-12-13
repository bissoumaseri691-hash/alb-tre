/**
 * Envoi d'un message WhatsApp par l'API Cloud OFFICIELLE de Meta (WhatsApp Business Platform).
 * Sert uniquement aux alertes INTERNES (équipe) : jamais à écrire à un client.
 *
 * Vérifié le 5 décembre 2026 dans la documentation de Meta :
 * - `POST https://graph.facebook.com/{version}/{phone-number-id}/messages`, jeton Bearer ;
 * - un message à l'initiative de l'entreprise doit être un MODÈLE approuvé (`type: "template"`) ;
 * - composant `body` : paramètres `text` dans l'ordre du modèle ; bouton URL dynamique :
 *   composant `button`, `sub_type: "url"`, `index`, un paramètre `text` = suffixe ajouté à
 *   l'adresse fixe du modèle (à encoder) ;
 * - version de l'API Graph : la même que pour Meta Lead Ads (`DEFAULT_META_GRAPH_VERSION`,
 *   surchargeable par META_GRAPH_VERSION) ;
 * - facturation au message (catégorie « utilitaire »), selon le pays du destinataire.
 * Sources : developers.facebook.com/docs/whatsapp/cloud-api/reference/messages,
 * developers.facebook.com/documentation/business-messaging/whatsapp/templates/components.
 */
import { z } from "zod";
import { env } from "@/lib/env";
import { DEFAULT_META_GRAPH_VERSION } from "@/lib/meta/graph";

export type WhatsAppTemplateMessage = {
  /** Destinataire au format international, chiffres seulement (« 33612345678 »). */
  to: string;
  template: string;
  /** Code de langue du modèle (« fr »). */
  language: string;
  /** Valeurs des variables {{1}}, {{2}}… du corps, dans l'ordre. */
  bodyParams: readonly string[];
  /** Suffixe du bouton URL dynamique (premier bouton du modèle), déjà sans caractère spécial. */
  urlSuffix?: string;
};

export interface WhatsAppClient {
  /** Vrai si le jeton et le numéro d'envoi sont configurés. */
  readonly configured: boolean;
  sendTemplate(message: WhatsAppTemplateMessage): Promise<{ messageId: string }>;
}

export class WhatsAppError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: number | null,
  ) {
    super(message);
    this.name = "WhatsAppError";
  }
}

/**
 * Valeur d'une variable de modèle : WhatsApp refuse les sauts de ligne, les tabulations et plus
 * de quatre espaces de suite. Jamais vide (refusé aussi) ; bornée (60 caractères par défaut ; le
 * corps entier d'un modèle est limité à 1 024 caractères).
 */
export function templateParam(value: string | null | undefined, fallback: string, maxLength = 60): string {
  const clean = (value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim()
    .slice(0, maxLength)
    .trim();
  return clean.length > 0 ? clean : fallback;
}

const SuccessSchema = z.object({ messages: z.array(z.object({ id: z.string().min(1) })).min(1) });
const ErrorSchema = z.object({ error: z.object({ message: z.string().optional(), code: z.number().optional() }) });

export type WhatsAppClientOptions = {
  token?: string;
  phoneNumberId?: string;
  version?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

export function createWhatsAppClient(opts: WhatsAppClientOptions = {}): WhatsAppClient {
  const read = () => {
    const e = env();
    return {
      token: opts.token ?? e.WHATSAPP_ACCESS_TOKEN ?? "",
      phoneNumberId: opts.phoneNumberId ?? e.WHATSAPP_PHONE_NUMBER_ID ?? "",
      version: opts.version || e.META_GRAPH_VERSION || DEFAULT_META_GRAPH_VERSION,
    };
  };
  const isConfigured = () => {
    const c = read();
    return c.token.length > 0 && /^\d{5,30}$/.test(c.phoneNumberId);
  };
  return {
    get configured() {
      return isConfigured();
    },
    async sendTemplate(m) {
      const c = read();
      if (!isConfigured()) throw new WhatsAppError("WhatsApp n'est pas configuré (jeton ou numéro d'envoi absent).", null, null);
      if (!/^\d{8,15}$/.test(m.to)) throw new WhatsAppError("Numéro de destinataire invalide.", null, null);
      if (!/^v\d+\.\d+$/.test(c.version)) throw new WhatsAppError("Version de l'API Graph invalide.", null, null);

      const components: unknown[] = [
        { type: "body", parameters: m.bodyParams.map((text) => ({ type: "text", text })) },
      ];
      if (m.urlSuffix) {
        components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: m.urlSuffix }] });
      }
      const body = {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: m.to,
        type: "template",
        template: { name: m.template, language: { code: m.language }, components },
      };

      let res: Response;
      try {
        res = await (opts.fetch ?? fetch)(`https://graph.facebook.com/${c.version}/${c.phoneNumberId}/messages`, {
          method: "POST",
          headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
        });
      } catch (err) {
        throw new WhatsAppError(`WhatsApp injoignable : ${err instanceof Error ? err.name : "erreur réseau"}.`, null, null);
      }
      const json: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const parsed = ErrorSchema.safeParse(json);
        // Message de Meta borné ; il ne contient jamais le jeton (envoyé en en-tête).
        const detail = parsed.success ? (parsed.data.error.message ?? "").slice(0, 200) : "";
        throw new WhatsAppError(`WhatsApp a refusé l'envoi (HTTP ${res.status})${detail ? ` : ${detail}` : ""}.`, res.status, parsed.success ? (parsed.data.error.code ?? null) : null);
      }
      const ok = SuccessSchema.safeParse(json);
      if (!ok.success) throw new WhatsAppError("Réponse inattendue de WhatsApp.", res.status, null);
      return { messageId: ok.data.messages[0].id };
    },
  };
}

/** Faux client pour les tests : enregistre les envois, peut échouer à la demande. */
export type FakeWhatsAppClient = WhatsAppClient & { sent: WhatsAppTemplateMessage[]; failNext: number };

export function createFakeWhatsAppClient(configured = true): FakeWhatsAppClient {
  const fake: FakeWhatsAppClient = {
    configured,
    sent: [],
    failNext: 0,
    async sendTemplate(m) {
      if (fake.failNext > 0) {
        fake.failNext -= 1;
        throw new WhatsAppError("Échec simulé.", 500, null);
      }
      fake.sent.push(m);
      return { messageId: `wamid.fake-${fake.sent.length}` };
    },
  };
  return fake;
}
