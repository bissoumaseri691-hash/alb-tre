"use server";

import { z } from "zod";
import { getDb } from "@/db";
import { MAX_TOKEN_LENGTH } from "@/lib/messaging/tokens";
import { processUnsubscribe } from "@/lib/messaging/unsubscribe";
import { captureError } from "@/lib/observability";
import { UNSUBSCRIBE_MESSAGES, type UnsubscribeState } from "./state";

const FormSchema = z.object({ t: z.string().min(1).max(MAX_TOKEN_LENGTH) });

/**
 * Confirmation de désinscription (POST via action serveur, jamais sur un simple GET :
 * les préchargements de liens des messageries ne doivent pas désinscrire quelqu'un).
 * Page publique : l'autorisation est le jeton signé lui-même (but « desinscription »).
 */
export async function confirmUnsubscribe(_prev: UnsubscribeState, formData: FormData): Promise<UnsubscribeState> {
  const parsed = FormSchema.safeParse({ t: formData.get("t") });
  if (!parsed.success) return { status: "erreur", message: UNSUBSCRIBE_MESSAGES.invalidLink };
  try {
    const result = await processUnsubscribe(getDb(), parsed.data.t, { source: "lien_desinscription" });
    if (!result.ok) return { status: "erreur", message: UNSUBSCRIBE_MESSAGES.invalidLink };
    return { status: "ok", kind: result.kind, masked: result.masked };
  } catch (err) {
    captureError(err, { source: "desinscription", etape: "enregistrement-opposition" });
    return { status: "erreur", message: UNSUBSCRIBE_MESSAGES.technical };
  }
}
