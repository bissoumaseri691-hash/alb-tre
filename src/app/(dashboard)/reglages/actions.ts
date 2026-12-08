"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { runAction } from "@/lib/dashboard/actions";
import { requirePermission, type ActionResult, type ActionState } from "@/lib/dashboard/context";
import {
  decideTemplate,
  saveAiSettings,
  saveCollecteSettings,
  saveCompanySettings,
  saveHorairesSettings,
  saveNotificationsSettings,
  saveTemplate,
  saveZoneSettings,
} from "@/lib/dashboard/settings";
import { saveContractSettings, saveDevisSettings, saveNumberingSettings, saveRemunerationSettings, saveTravelFees, saveWelcomeOfferSettings, saveWindowGridSettings } from "@/lib/dashboard/pricing-settings";
import { saveChecklistSettings, saveOfferedServices, saveSitePricesSettings, saveSitePromisesSettings, saveSiteSettings } from "@/lib/dashboard/site-settings";
import { saveAdsSettings } from "@/lib/dashboard/ads-settings";
import { saveVeilleSettings } from "@/lib/dashboard/veille-settings";
import { saveUser } from "@/lib/dashboard/users";
import { createGeoplateformeGeocoder } from "@/lib/geo";

/**
 * Actions de l'écran « Réglages ». Chacune commence par sa barrière d'accès ; la logique
 * revérifie le droit et valide le formulaire.
 */

export async function saveCompanyAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.societe", async () => {
    const result = await saveCompanySettings(getDb(), user, form);
    // Nom et couleur apparaissent dans tout le tableau de bord (menu, en-tête).
    if (result.ok) revalidatePath("/", "layout");
    return result;
  });
}

export async function saveZoneAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.zone", async () => {
    const result = await saveZoneSettings({ db: getDb(), geocoder: createGeoplateformeGeocoder() }, user, form);
    if (result.ok) revalidatePath("/reglages");
    return result;
  });
}

export async function saveTemplateAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.modele", async () => {
    const result = await saveTemplate(getDb(), user, form);
    if (result.ok) revalidatePath("/reglages");
    return result;
  });
}

export async function decideTemplateAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("templates:approve");
  return runAction("reglages.modele.approbation", async () => {
    const result = await decideTemplate(getDb(), user, form, new Date());
    if (result.ok) revalidatePath("/reglages");
    return result;
  });
}

export async function saveCollecteAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.collecte", async () => {
    const result = await saveCollecteSettings(getDb(), user, form);
    if (result.ok) revalidatePath("/reglages");
    return result;
  });
}

export async function saveHorairesAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.horaires", async () => {
    const result = await saveHorairesSettings(getDb(), user, form);
    // Le fuseau sert aussi aux écrans Agents et Indicateurs (mois civil).
    if (result.ok) revalidatePath("/", "layout");
    return result;
  });
}

export async function saveNotificationsAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.notifications", async () => {
    const result = await saveNotificationsSettings(getDb(), user, form);
    if (result.ok) revalidatePath("/reglages");
    return result;
  });
}

export async function saveAiAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.ia", async () => {
    const result = await saveAiSettings(getDb(), user, form);
    // Le plafond est affiché sur l'écran Agents.
    if (result.ok) revalidatePath("/", "layout");
    return result;
  });
}

export async function saveUserAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.utilisateur", async () => {
    const result = await saveUser(getDb(), user, form);
    // Noms et comptes actifs apparaissent dans le pipeline et les fiches (assignation).
    if (result.ok) revalidatePath("/", "layout");
    return result;
  });
}

// ---------------------------------------------------------------------------
// Grille tarifaire (phase 2)
// ---------------------------------------------------------------------------

export async function saveWindowGridAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.grille", async () => {
    const result = await saveWindowGridSettings(getDb(), user, form);
    if (result.ok) revalidatePath("/reglages");
    return result;
  });
}

export async function saveDevisAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.devis", async () => {
    const result = await saveDevisSettings(getDb(), user, form);
    if (result.ok) revalidatePath("/reglages");
    return result;
  });
}

export async function saveWelcomeOfferAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.offre_bienvenue", async () => {
    const result = await saveWelcomeOfferSettings(getDb(), user, form);
    if (result.ok) revalidatePath("/reglages");
    return result;
  });
}

export async function saveContractAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.contrat", async () => {
    const result = await saveContractSettings(getDb(), user, form);
    if (result.ok) revalidatePath("/reglages");
    return result;
  });
}

export async function saveNumberingAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.numerotation", async () => {
    const result = await saveNumberingSettings(getDb(), user, form);
    if (result.ok) revalidatePath("/reglages");
    return result;
  });
}

export async function saveTravelFeesAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.deplacement", async () => {
    const result = await saveTravelFees(getDb(), user, form);
    if (result.ok) revalidatePath("/reglages");
    return result;
  });
}

export async function saveOfferedServicesAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.prestations", async () => {
    const result = await saveOfferedServices(getDb(), user, form);
    if (result.ok) {
      revalidatePath("/reglages");
      revalidatePath("/", "layout");
    }
    return result;
  });
}

export async function saveSitePromisesAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.site-promesses", async () => {
    const result = await saveSitePromisesSettings(getDb(), user, form);
    if (result.ok) {
      revalidatePath("/reglages");
      revalidatePath("/", "layout");
    }
    return result;
  });
}

export async function saveSitePricesAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.site-tarifs", async () => {
    const result = await saveSitePricesSettings(getDb(), user, form);
    if (result.ok) {
      revalidatePath("/reglages");
      revalidatePath("/", "layout");
    }
    return result;
  });
}

export async function saveSiteAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.site", async () => {
    const result = await saveSiteSettings(getDb(), user, form);
    if (result.ok) {
      revalidatePath("/reglages");
      revalidatePath("/", "layout");
    }
    return result;
  });
}

export async function saveChecklistAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.checklist", async () => {
    const result = await saveChecklistSettings(getDb(), user, form);
    if (result.ok) revalidatePath("/reglages");
    return result;
  });
}

export async function saveVeilleAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.veille", async () => {
    const result = await saveVeilleSettings(getDb(), user, form);
    if (result.ok) {
      revalidatePath("/reglages");
      revalidatePath("/veille");
    }
    return result;
  });
}

export async function saveAdsAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.publicite", async () => {
    const result = await saveAdsSettings(getDb(), user, form);
    if (result.ok) revalidatePath("/reglages");
    return result;
  });
}

export async function saveRemunerationAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("settings:edit");
  return runAction("reglages.remuneration", async () => {
    const result = await saveRemunerationSettings(getDb(), user, form);
    if (result.ok) {
      revalidatePath("/reglages");
      revalidatePath("/gains");
    }
    return result;
  });
}
