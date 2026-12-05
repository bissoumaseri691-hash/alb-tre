import { eq } from "drizzle-orm";
import { settings } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import {
  SETTINGS_DEFAULTS,
  SETTINGS_SCHEMAS,
  SETTING_KEYS,
  type SettingKey,
  type SettingValue,
} from "./schema";

export * from "./schema";

export class InvalidSettingError extends Error {
  constructor(
    public readonly key: SettingKey,
    message: string,
  ) {
    super(`Réglage « ${key} » invalide : ${message}`);
    this.name = "InvalidSettingError";
  }
}

/**
 * Lit un réglage. Absent en base => valeur par défaut.
 * Présent mais invalide => erreur explicite (on ne devine jamais une valeur métier).
 */
export async function getSetting<K extends SettingKey>(db: DbOrTx, key: K): Promise<SettingValue<K>> {
  const rows = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, key)).limit(1);
  if (rows.length === 0) return structuredClone(SETTINGS_DEFAULTS[key]);
  const parsed = SETTINGS_SCHEMAS[key].safeParse(rows[0].value);
  if (!parsed.success) {
    throw new InvalidSettingError(key, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  return parsed.data as SettingValue<K>;
}

/** Écrit un réglage après validation Zod. */
export async function setSetting<K extends SettingKey>(
  db: DbOrTx,
  key: K,
  value: SettingValue<K>,
  updatedBy: string | null,
): Promise<SettingValue<K>> {
  const parsed = SETTINGS_SCHEMAS[key].safeParse(value);
  if (!parsed.success) {
    throw new InvalidSettingError(key, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  await db
    .insert(settings)
    .values({ key, value: parsed.data, updatedBy })
    .onConflictDoUpdate({ target: settings.key, set: { value: parsed.data, updatedBy, updatedAt: new Date() } });
  return parsed.data as SettingValue<K>;
}

/**
 * Lit, modifie et réécrit un réglage dans une transaction, la ligne verrouillée : deux
 * enregistrements rapprochés (deux onglets) ne s'écrasent pas l'un l'autre. `change` reçoit
 * la valeur actuelle (ou par défaut) et renvoie la nouvelle, validée avant écriture.
 */
export async function updateSetting<K extends SettingKey>(
  db: DbOrTx,
  key: K,
  updatedBy: string | null,
  change: (current: SettingValue<K>) => SettingValue<K>,
): Promise<SettingValue<K>> {
  return db.transaction(async (tx) => {
    await tx.select({ key: settings.key }).from(settings).where(eq(settings.key, key)).for("update");
    const current = await getSetting(tx, key);
    return setSetting(tx, key, change(current), updatedBy);
  });
}

/** Insère les valeurs par défaut manquantes (n'écrase jamais un réglage existant). */
export async function seedDefaultSettings(db: DbOrTx): Promise<void> {
  for (const key of SETTING_KEYS) {
    await db.insert(settings).values({ key, value: SETTINGS_DEFAULTS[key] }).onConflictDoNothing();
  }
}

/** Remplace `{{nom_societe}}` dans un texte de réglage. */
export function withCompanyName(text: string, companyName: string): string {
  return text.replaceAll("{{nom_societe}}", companyName);
}
