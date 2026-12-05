"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { inngest, leadReceived } from "@/inngest/client";
import { DEMANDE_MESSAGES, createDemandeFormToken, readDemandeValues, submitDemande } from "@/lib/forms";
import { parseLeadOrigin } from "@/lib/crm/origin";
import { env } from "@/lib/env";
import { FORM_TOKEN_FIELD, HONEYPOT_FIELD, ORIGIN_FIELDS, PHOTOS_FIELD, type DemandeFormState } from "@/lib/forms/shared";
import { demandeThrottle } from "@/lib/forms/throttle";
import { captureError } from "@/lib/observability";
import { uploadLeadPhotos } from "@/lib/storage";

function text(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value : "";
}

/** Domaine du site (APP_URL) : une visite venue de nos propres pages n'a pas de « site d'origine ». */
function siteHost(): string | null {
  try {
    return new URL(env().APP_URL).hostname;
  } catch {
    return null;
  }
}

/**
 * Envoi du formulaire du site. Page publique : la protection est le jeton signé du formulaire
 * (anti-robot, idempotence), le pot de miel et la limite par adresse IP ; toute la logique est
 * dans `submitDemande`.
 */
export async function submitDemandeAction(prev: DemandeFormState, formData: FormData): Promise<DemandeFormState> {
  const values = readDemandeValues((name) => formData.get(name));
  // Un champ fichier laissé vide envoie un fichier sans nom et sans contenu.
  const photos = formData.getAll(PHOTOS_FIELD).filter((v): v is File => v instanceof File && v.size > 0);

  let result: Awaited<ReturnType<typeof submitDemande>>;
  try {
    result = await submitDemande(
      {
        db: getDb(),
        now: () => new Date(),
        emitLeadReceived: async (leadId) => {
          await inngest.send(leadReceived.create({ leadId }, { id: `lead-recu-${leadId}` }));
        },
        uploadPhotos: uploadLeadPhotos,
        reportError: (err, context) => captureError(err, context),
        newFormToken: (consentText) => createDemandeFormToken(new Date(), consentText),
        throttle: await demandeThrottle(),
      },
      {
        values,
        formToken: text(formData.get(FORM_TOKEN_FIELD)),
        honeypot: text(formData.get(HONEYPOT_FIELD)),
        photos,
        origin: parseLeadOrigin(
          {
            page: text(formData.get(ORIGIN_FIELDS.page)),
            landing: text(formData.get(ORIGIN_FIELDS.landing)),
            referrer: text(formData.get(ORIGIN_FIELDS.referrer)),
          },
          siteHost(),
        ),
      },
    );
  } catch (err) {
    // Base non configurée (getDb) ou secret de signature absent : configuration à corriger.
    captureError(err, { source: "formulaire-demande", etape: "configuration" });
    return { ...prev, status: "erreur", message: DEMANDE_MESSAGES.technical, fieldErrors: {}, values };
  }

  // redirect() interrompt l'action par une exception : hors de tout try/catch.
  if (result.ok) redirect(result.photosSkipped ? "/demande/merci?photos=0" : "/demande/merci");

  return {
    status: "erreur",
    message: result.message,
    fieldErrors: result.fieldErrors,
    values,
    formToken: result.formToken,
    consentText: result.consentText ?? prev.consentText,
  };
}
