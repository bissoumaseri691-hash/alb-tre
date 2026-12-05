import "server-only";
/**
 * Réglages > « Publicité » (agent 4) : compte publicitaire, plafond quotidien, seuils d'alerte et
 * de coupure, heure du rapport, pixel, écriture chez Meta autorisée ou non (phase 4d).
 * Propriétaire uniquement (`settings:edit`), revérifié ici.
 */
import type { Db } from "@/db/types";
import { can } from "@/lib/auth/roles";
import { parseEurosToCents } from "@/lib/pricing/money";
import { updateSetting } from "@/lib/settings";
import { actionError, actionOk, type ActionResult } from "./context";
import { FORBIDDEN, formObject, type Actor } from "./settings";

const EUR_FIELDS = {
  plafondJour: "plafondJourCents",
  seuilDepenseJour: "seuilDepenseJourCents",
  seuilCoutParDevis: "seuilCoutParDevisCents",
} as const;

export async function saveAdsSettings(db: Db, actor: Actor, form: FormData): Promise<ActionResult> {
  if (!can(actor, "settings:edit")) return actionError(FORBIDDEN);
  const values = formObject(form);
  // « act_123 » collé depuis le Gestionnaire de publicités : accepté, préfixe retiré.
  const compteId = String(values.compteId ?? "").trim().replace(/^act_/i, "");
  if (!/^\d{0,25}$/.test(compteId)) {
    return actionError("Identifiant du compte : chiffres seulement (ex. 1234567890).", { compteId: "Chiffres seulement." });
  }
  const pixelId = String(values.pixelId ?? "").trim();
  if (!/^\d{0,25}$/.test(pixelId)) return actionError("Identifiant du pixel : chiffres seulement.", { pixelId: "Chiffres seulement." });
  const amounts: Record<string, number> = {};
  for (const [field, key] of Object.entries(EUR_FIELDS)) {
    const cents = parseEurosToCents(String(values[field] ?? ""));
    if (cents === null) return actionError("Montant illisible : écrivez par exemple 30 ou 30,50.", { [field]: "Montant en euros." });
    amounts[key] = cents;
  }
  const minLeads = Number(String(values.minLeadsAvantCoupure ?? "").trim());
  if (!Number.isInteger(minLeads) || minLeads < 1 || minLeads > 1000) {
    return actionError("Nombre de leads : un entier entre 1 et 1000.", { minLeadsAvantCoupure: "Entre 1 et 1000." });
  }
  const hour = Number(String(values.heureRapport ?? "").trim());
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return actionError("Heure du rapport : entre 0 et 23.", { heureRapport: "Entre 0 et 23." });
  await updateSetting(db, "publicite", actor.id, () => ({
    compteId,
    plafondJourCents: amounts.plafondJourCents,
    seuilDepenseJourCents: amounts.seuilDepenseJourCents,
    seuilCoutParDevisCents: amounts.seuilCoutParDevisCents,
    minLeadsAvantCoupure: minLeads,
    heureRapport: hour,
    pixelId,
    // Case non cochée : absente du formulaire → écriture coupée.
    ecritureMeta: form.get("ecritureMeta") === "on",
  }));
  return actionOk("Réglages de la publicité enregistrés.");
}
