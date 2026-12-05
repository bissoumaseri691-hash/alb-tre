import { z } from "zod";
import { env } from "@/lib/env";

/**
 * Client Telegram (Bot API, méthode sendMessage).
 * Doc vérifiée : https://core.telegram.org/bots/api#sendmessage
 * - POST https://api.telegram.org/bot<token>/sendMessage, corps JSON ;
 * - `text` : 1 à 4096 caractères ; texte brut (aucun `parse_mode` : rien à échapper) ;
 * - `link_preview_options: { is_disabled: true }` (remplace `disable_web_page_preview`, Bot API 7.0) ;
 * - réponse `{ ok, result }` ou `{ ok: false, error_code, description }`.
 *
 * Le jeton du bot fait partie de l'URL : il n'apparaît jamais dans une erreur ni un journal.
 */

export interface TelegramClient {
  sendMessage(chatId: string, text: string): Promise<void>;
}

export const TELEGRAM_MAX_TEXT_LENGTH = 4096;
const TELEGRAM_API = "https://api.telegram.org";

export class TelegramError extends Error {
  constructor(
    message: string,
    public readonly errorCode: number | null = null,
  ) {
    super(message);
    this.name = "TelegramError";
  }
}

const TelegramResponseSchema = z.object({
  ok: z.boolean(),
  description: z.string().optional(),
  error_code: z.number().optional(),
});

const CHAT_ID_RE = /^(?:-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/;

export type TelegramClientOptions = { token?: string; fetch?: typeof fetch; timeoutMs?: number };

export function createTelegramClient(opts: TelegramClientOptions = {}): TelegramClient {
  return {
    async sendMessage(chatId, text) {
      const token = opts.token ?? env().TELEGRAM_BOT_TOKEN;
      if (!token) throw new TelegramError("TELEGRAM_BOT_TOKEN manquant : notification Telegram impossible.");
      if (!CHAT_ID_RE.test(chatId)) throw new TelegramError("Identifiant de discussion Telegram invalide.");
      const body = {
        chat_id: chatId,
        text: text.length > TELEGRAM_MAX_TEXT_LENGTH ? `${text.slice(0, TELEGRAM_MAX_TEXT_LENGTH - 1)}…` : text,
        link_preview_options: { is_disabled: true },
      };

      const fetchImpl = opts.fetch ?? fetch;
      let res: Response;
      try {
        res = await fetchImpl(`${TELEGRAM_API}/bot${token}/sendMessage`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
        });
      } catch (err) {
        // Pas de `cause` : l'erreur réseau d'origine peut contenir l'URL, donc le jeton.
        throw new TelegramError(`Telegram : échec réseau (${err instanceof Error ? err.name : "inconnu"}).`);
      }

      const parsed = TelegramResponseSchema.safeParse(await res.json().catch(() => null));
      if (!res.ok || !parsed.success || !parsed.data.ok) {
        const code = parsed.success ? (parsed.data.error_code ?? res.status) : res.status;
        const description = parsed.success && parsed.data.description ? ` ${parsed.data.description}` : "";
        throw new TelegramError(`Telegram : erreur ${code}${description}`.replaceAll(token, "***"), code);
      }
    },
  };
}

export type FakeTelegramClient = TelegramClient & {
  sent: Array<{ chatId: string; text: string }>;
  /** Fait échouer tous les envois vers ces discussions. */
  failFor: Set<string>;
};

export function createFakeTelegramClient(): FakeTelegramClient {
  const client: FakeTelegramClient = {
    sent: [],
    failFor: new Set(),
    async sendMessage(chatId, text) {
      if (client.failFor.has(chatId)) throw new TelegramError("Telegram : erreur 403 Forbidden: bot was blocked by the user", 403);
      client.sent.push({ chatId, text });
    },
  };
  return client;
}
