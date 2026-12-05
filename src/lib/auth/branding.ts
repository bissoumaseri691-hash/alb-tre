import type { DbOrTx } from "@/db/types";
import { getSetting } from "@/lib/settings";

/** Valeur de remplacement tant que le dirigeant n'a pas saisi le nom (`[NOM_SOCIETE]`). */
function isPlaceholder(name: string): boolean {
  return /^\[.*\]$/.test(name.trim());
}

/**
 * Nom commercial de la société (réglage `societe.nom`) pour l'en-tête des pages de
 * connexion et l'émetteur TOTP affiché dans l'application d'authentification.
 * `null` si non défini ou base indisponible : la connexion ne doit jamais en dépendre.
 */
export async function loadCompanyName(getDbOrDb: DbOrTx | (() => DbOrTx)): Promise<string | null> {
  try {
    const db = typeof getDbOrDb === "function" ? getDbOrDb() : getDbOrDb;
    const company = await getSetting(db, "societe");
    const name = company.nom.trim();
    return name && !isPlaceholder(name) ? name : null;
  } catch {
    return null;
  }
}
