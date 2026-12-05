import "server-only";
import { getDb } from "@/db";
import { createDemandeFormToken, loadSiteConsentText } from "@/lib/forms";
import { initialDemandeFormState, SERVICE_OPTIONS, type DemandeFormState } from "@/lib/forms/shared";
import { captureError } from "@/lib/observability";

/**
 * État initial d'un formulaire de demande (jeton signé frais + texte de consentement en vigueur).
 * `null` si la configuration empêche tout envoi (base ou secret de signature absents) : la page
 * affiche alors le téléphone à la place du formulaire.
 */
export async function prepareDemandeForm(source: string): Promise<DemandeFormState | null> {
  try {
    const consentText = await loadSiteConsentText(getDb());
    return initialDemandeFormState({ consentText, formToken: createDemandeFormToken(new Date(), consentText) });
  } catch (err) {
    captureError(err, { source, etape: "affichage-formulaire" });
    return null;
  }
}

/** Prestation présélectionnée depuis l'URL (`?service=…`), seulement si elle existe au catalogue. */
export function preselectedService(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return v && SERVICE_OPTIONS.some((o) => o.value === v) ? v : undefined;
}
