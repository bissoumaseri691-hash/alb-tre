"use server";

import { getDb } from "@/db";
import { complementReceived, inngest } from "@/inngest/client";
import { COMPLEMENT_MESSAGES, readComplementValues, submitComplement } from "@/lib/forms";
import { COMPLEMENT_TOKEN_FIELD, type ComplementFormState } from "@/lib/forms/shared";
import { captureError } from "@/lib/observability";

/**
 * Envoi du mini-formulaire de complément. Page publique : l'autorisation est le lien signé
 * lui-même (but « complement », identifiant de la demande) ; il est vérifié de nouveau ici.
 */
export async function submitComplementAction(
  _prev: ComplementFormState,
  formData: FormData,
): Promise<ComplementFormState> {
  const values = readComplementValues((name) => formData.get(name));
  const token = formData.get(COMPLEMENT_TOKEN_FIELD);

  try {
    const result = await submitComplement(
      {
        db: getDb(),
        now: () => new Date(),
        emitComplementReceived: async (leadId, eventId) => {
          await inngest.send(complementReceived.create({ leadId }, { id: eventId }));
        },
        reportError: (err, context) => captureError(err, context),
      },
      { token: typeof token === "string" ? token : "", values },
    );
    if (result.ok) return { status: "envoye", message: null, fieldErrors: {}, values };
    switch (result.kind) {
      case "lien_invalide":
      case "deja_complete":
        return { status: result.kind, message: null, fieldErrors: {}, values };
      case "erreurs":
        return { status: "erreur", message: result.message, fieldErrors: result.fieldErrors, values };
      case "technique":
        return { status: "erreur", message: result.message, fieldErrors: {}, values };
    }
  } catch (err) {
    // Base non configurée (getDb) ou secret de signature absent : configuration à corriger.
    captureError(err, { source: "formulaire-complement", etape: "configuration" });
    return { status: "erreur", message: COMPLEMENT_MESSAGES.technical, fieldErrors: {}, values };
  }
}
