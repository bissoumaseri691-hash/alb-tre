import "server-only";
import { cache } from "react";
import { connection } from "next/server";
import { getDb } from "@/db";
import { getSetting, SETTINGS_DEFAULTS, type SettingValue } from "@/lib/settings";
import { captureError } from "@/lib/observability";

export type PublicCompany = {
  societe: SettingValue<"societe">;
  /** Faux si la base n'est pas joignable ou pas configurée (valeurs par défaut affichées). */
  fromDatabase: boolean;
};

/**
 * Identité de la société pour les pages publiques (en-tête, pied de page,
 * politique de confidentialité). Lue dans les réglages en base, jamais en dur.
 *
 * - `connection()` force le rendu à la requête : sans lui, Next.js prérendrait la page
 *   au build (sans base) et figerait les valeurs par défaut.
 * - Base absente ou en erreur : valeurs par défaut neutres, l'erreur est signalée.
 * - `cache` : une seule lecture par requête, partagée entre la mise en page et la page.
 */
export const loadPublicCompany = cache(async (): Promise<PublicCompany> => {
  // Hors du try : pendant le prérendu, connection() interrompt volontairement le rendu.
  await connection();
  try {
    const societe = await getSetting(getDb(), "societe");
    return { societe, fromDatabase: true };
  } catch (err) {
    captureError(err, { source: "pages-publiques", etape: "lecture-reglage-societe" });
    return { societe: structuredClone(SETTINGS_DEFAULTS.societe), fromDatabase: false };
  }
});
