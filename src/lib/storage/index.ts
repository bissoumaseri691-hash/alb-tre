import "server-only";
import { createSupabaseAdminClient } from "@/lib/auth";
import { env } from "@/lib/env";
import {
  DEFAULT_SIGNED_URL_TTL_SECONDS,
  createSignedPhotoUrls,
  removePhotosFromBucket,
  uploadPhotosToBucket,
  type PhotoBucket,
} from "./photos";

/**
 * Stockage des photos (serveur uniquement) : bucket PRIVÉ `SUPABASE_PHOTOS_BUCKET` (« photos »
 * par défaut), atteint avec le client d'administration Supabase (clé secrète, contourne les
 * règles RLS du stockage : l'autorisation est vérifiée par l'appelant). Les photos ne sont
 * jamais publiques : on les affiche via des liens signés de courte durée.
 *
 * Côté navigateur, importer `@/lib/storage/photos` (contrôles sans dépendance serveur).
 */
export {
  PHOTO_CONSTRAINTS,
  PHOTO_MIME_TYPES,
  DEFAULT_SIGNED_URL_TTL_SECONDS,
  MAGIC_BYTES_LENGTH,
  PhotoValidationError,
  validatePhotoFiles,
  inspectPhotoFiles,
  detectPhotoMime,
  uploadPhotosToBucket,
  createSignedPhotoUrls,
  removePhotosFromBucket,
  REMOVE_BATCH_SIZE,
  assertSafePrefix,
  isSafePhotoPath,
  type PhotoBucket,
  type PhotoMimeType,
  type PhotoValidation,
  type InspectedPhoto,
  type UploadOptions,
} from "./photos";

async function photosBucket(): Promise<PhotoBucket> {
  const client = await createSupabaseAdminClient();
  return client.storage.from(env().SUPABASE_PHOTOS_BUCKET);
}

/**
 * Contrôle complet (nombre, taille, octets réels) puis dépôt des photos sous `<prefix>/<uuid>.<ext>`.
 * Lève `PhotoValidationError` si un fichier est refusé. Renvoie les chemins de stockage.
 */
export async function uploadLeadPhotos(files: File[], prefix: string): Promise<string[]> {
  if (files.length === 0) return [];
  return uploadPhotosToBucket(await photosBucket(), files, prefix);
}

/**
 * Vrai si le stockage des photos est configuré (adresse Supabase et clé secrète présentes).
 * Sans lui, aucune photo n'a pu être déposée : les écrans et l'effacement RGPD le tolèrent.
 */
export function isPhotoStorageConfigured(): boolean {
  const e = env();
  return Boolean(e.NEXT_PUBLIC_SUPABASE_URL && e.SUPABASE_SECRET_KEY);
}

/** Supprime des photos du bucket privé (effacement RGPD). Lève une erreur si le stockage refuse. */
export async function removeLeadPhotos(paths: string[]): Promise<number> {
  if (paths.length === 0) return 0;
  return removePhotosFromBucket(await photosBucket(), paths);
}

/** Liens signés temporaires (15 min par défaut) vers des photos du bucket privé. */
export async function getSignedPhotoUrls(
  paths: string[],
  expiresInSeconds: number = DEFAULT_SIGNED_URL_TTL_SECONDS,
): Promise<string[]> {
  if (paths.length === 0) return [];
  return createSignedPhotoUrls(await photosBucket(), paths, expiresInSeconds);
}
