/**
 * Photos des demandes (formulaire du site, mini-formulaire de complément) : contrôles et dépôt
 * dans le bucket PRIVÉ de Supabase Storage. Aucune dépendance serveur ici : ce fichier peut être
 * importé côté navigateur pour contrôler les fichiers avant envoi (`validatePhotoFiles`).
 *
 * Sécurité :
 * - le type réel est lu dans les premiers octets (« nombres magiques »), jamais déduit du seul
 *   type MIME annoncé par le navigateur ni de l'extension ;
 * - le nom d'objet est aléatoire (`crypto.randomUUID()`) sous un préfixe contrôlé : le nom de
 *   fichier fourni par l'utilisateur n'est jamais utilisé ;
 * - le type de contenu enregistré est le type détecté.
 *
 * API Supabase vérifiée (supabase-js 2.119, storage-js) :
 * `storage.from(bucket).upload(path, body, { contentType, upsert, cacheControl })` ->
 * `{ data: { id, path, fullPath } | null, error }` ;
 * `storage.from(bucket).createSignedUrls(paths, expiresIn)` ->
 * `{ data: [{ path, signedUrl, error }] | null, error }` ; `remove(paths)`.
 */

export const PHOTO_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"] as const;
export type PhotoMimeType = (typeof PHOTO_MIME_TYPES)[number];

export const PHOTO_CONSTRAINTS: { maxBytes: number; maxCount: number; mimeTypes: readonly PhotoMimeType[] } = {
  /** 8 Mo par photo. */
  maxBytes: 8 * 1024 * 1024,
  maxCount: 6,
  mimeTypes: PHOTO_MIME_TYPES,
};

const EXTENSIONS: Record<PhotoMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
};

/** Types annoncés tolérés : certains navigateurs ne renseignent rien pour le HEIC. */
const UNKNOWN_DECLARED_TYPES = new Set(["", "application/octet-stream"]);

/** Marques ISO-BMFF (« ftyp ») des images HEIC / HEIF. */
const HEIC_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs"]);
const HEIF_BRANDS = new Set(["mif1", "msf1"]);

/** Nombre d'octets à lire pour reconnaître le format. */
export const MAGIC_BYTES_LENGTH = 16;

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

/**
 * Type réel d'une image d'après ses premiers octets :
 * JPEG `FF D8 FF` ; PNG `89 50 4E 47 0D 0A 1A 0A` ; WebP `RIFF....WEBP` ;
 * HEIC/HEIF `....ftyp<marque>` (heic, heix, hevc… / mif1, msf1). `null` sinon.
 */
export function detectPhotoMime(bytes: Uint8Array): PhotoMimeType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp";
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === "ftyp") {
    const brand = ascii(bytes, 8, 12);
    if (HEIC_BRANDS.has(brand)) return "image/heic";
    if (HEIF_BRANDS.has(brand)) return "image/heif";
  }
  return null;
}

export type PhotoValidation = { ok: true } | { ok: false; error: string };

const FORMATS_LABEL = "JPEG, PNG, WebP ou HEIC";

/**
 * Contrôle rapide et synchrone (nombre, taille, type annoncé), utilisable dans le navigateur.
 * Il NE suffit PAS côté serveur : `inspectPhotoFiles()` (appelé par le dépôt) vérifie en plus
 * les octets réels de chaque fichier.
 */
export function validatePhotoFiles(files: File[]): PhotoValidation {
  if (files.length > PHOTO_CONSTRAINTS.maxCount) {
    return { ok: false, error: `${PHOTO_CONSTRAINTS.maxCount} photos au maximum.` };
  }
  const maxMb = Math.round(PHOTO_CONSTRAINTS.maxBytes / (1024 * 1024));
  for (const [i, file] of files.entries()) {
    const label = `Photo n° ${i + 1}`;
    if (file.size === 0) return { ok: false, error: `${label} : le fichier est vide.` };
    if (file.size > PHOTO_CONSTRAINTS.maxBytes) return { ok: false, error: `${label} : ${maxMb} Mo au maximum.` };
    const declared = (file.type ?? "").toLowerCase();
    if (!UNKNOWN_DECLARED_TYPES.has(declared) && !(PHOTO_MIME_TYPES as readonly string[]).includes(declared)) {
      return { ok: false, error: `${label} : format non accepté (${FORMATS_LABEL}).` };
    }
  }
  return { ok: true };
}

export type InspectedPhoto = { mime: PhotoMimeType; extension: string; bytes: Uint8Array<ArrayBuffer> };

/**
 * Contrôle complet côté serveur : `validatePhotoFiles()` puis lecture des octets réels
 * (nombres magiques). Renvoie le contenu et le type détecté de chaque fichier.
 */
export async function inspectPhotoFiles(
  files: File[],
): Promise<{ ok: true; photos: InspectedPhoto[] } | { ok: false; error: string }> {
  const quick = validatePhotoFiles(files);
  if (!quick.ok) return quick;
  const photos: InspectedPhoto[] = [];
  for (const [i, file] of files.entries()) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length === 0 || bytes.length > PHOTO_CONSTRAINTS.maxBytes) {
      return { ok: false, error: `Photo n° ${i + 1} : taille non acceptée.` };
    }
    const mime = detectPhotoMime(bytes.subarray(0, MAGIC_BYTES_LENGTH));
    if (!mime) {
      return { ok: false, error: `Photo n° ${i + 1} : le contenu n'est pas une image ${FORMATS_LABEL}.` };
    }
    photos.push({ mime, extension: EXTENSIONS[mime], bytes });
  }
  return { ok: true, photos };
}

/** Fichiers refusés au dépôt (message affichable à l'utilisateur). */
export class PhotoValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PhotoValidationError";
  }
}

/** Sous-ensemble de l'API `storage.from(bucket)` de supabase-js utilisé ici (injectable en test). */
export interface PhotoBucket {
  upload(
    path: string,
    body: Uint8Array<ArrayBuffer>,
    options: { contentType: string; upsert: boolean; cacheControl?: string },
  ): Promise<{ data: { path: string } | null; error: { message: string } | null }>;
  createSignedUrls(
    paths: string[],
    expiresIn: number,
  ): Promise<{
    data: Array<{ path: string | null; signedUrl: string | null; error: string | null }> | null;
    error: { message: string } | null;
  }>;
  remove(paths: string[]): Promise<{ error: { message: string } | null }>;
}

const PREFIX_RE = /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/;
/** Chemin d'objet : segments de lettres, chiffres, « . », « - », « _ » ; ni « .. », ni « / » initial. */
const OBJECT_PATH_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;
const MAX_OBJECT_PATH_LENGTH = 512;
const MAX_PREFIX_LENGTH = 200;

/** Préfixe de rangement (ex. « site/2026-11/<id> ») : lettres, chiffres, « - », « _ », « / ». */
export function assertSafePrefix(prefix: string): string {
  if (prefix.length === 0 || prefix.length > MAX_PREFIX_LENGTH || !PREFIX_RE.test(prefix)) {
    throw new Error("Préfixe de stockage des photos invalide.");
  }
  return prefix;
}

/** Vrai pour un chemin d'objet sûr (aucune remontée « .. », aucun « / » initial, caractères simples). */
export function isSafePhotoPath(path: string): boolean {
  return path.length <= MAX_OBJECT_PATH_LENGTH && OBJECT_PATH_RE.test(path) && !path.split("/").includes("..");
}

export type UploadOptions = {
  /** Générateur d'identifiants (tests) ; défaut : `crypto.randomUUID()`. */
  randomUUID?: () => string;
};

/**
 * Contrôle complet puis dépôt des photos sous `<prefix>/<uuid>.<ext>`. Tout ou rien : si un dépôt
 * échoue, les photos déjà déposées sont supprimées (au mieux) et une erreur est levée.
 * Renvoie les chemins de stockage (à enregistrer dans `leads.photos`).
 */
export async function uploadPhotosToBucket(
  bucket: PhotoBucket,
  files: File[],
  prefix: string,
  opts: UploadOptions = {},
): Promise<string[]> {
  const safePrefix = assertSafePrefix(prefix);
  if (files.length === 0) return [];
  const inspected = await inspectPhotoFiles(files);
  if (!inspected.ok) throw new PhotoValidationError(inspected.error);

  const newId = opts.randomUUID ?? (() => globalThis.crypto.randomUUID());
  const planned = inspected.photos.map((photo) => ({ photo, path: `${safePrefix}/${newId()}.${photo.extension}` }));

  const results = await Promise.allSettled(
    planned.map(async ({ photo, path }) => {
      const { error } = await bucket.upload(path, photo.bytes, {
        contentType: photo.mime,
        upsert: false,
        cacheControl: "3600",
      });
      if (error) throw new Error(error.message);
      return path;
    }),
  );

  const uploaded = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (uploaded.length !== planned.length) {
    if (uploaded.length > 0) {
      try {
        await bucket.remove(uploaded);
      } catch {
        // Nettoyage au mieux : des objets orphelins sans lien vers une demande restent privés.
      }
    }
    const failure = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    const reason = failure?.reason instanceof Error ? failure.reason.message : "erreur inconnue";
    throw new Error(`Échec du dépôt des photos dans le stockage : ${reason}`);
  }
  return planned.map((p) => p.path);
}

/** Nombre de chemins par appel de suppression (le stockage accepte des lots ; on reste modeste). */
export const REMOVE_BATCH_SIZE = 100;

/**
 * Supprime des photos du bucket (effacement RGPD). Les chemins non sûrs sont ignorés ; un
 * chemin déjà absent n'est pas une erreur (le stockage ne le renvoie simplement pas).
 * Lève une erreur si le stockage refuse un lot : l'appelant décide s'il continue.
 * Renvoie le nombre de chemins envoyés à la suppression.
 */
export async function removePhotosFromBucket(bucket: PhotoBucket, paths: string[]): Promise<number> {
  const safePaths = [...new Set(paths.filter(isSafePhotoPath))];
  for (let i = 0; i < safePaths.length; i += REMOVE_BATCH_SIZE) {
    const { error } = await bucket.remove(safePaths.slice(i, i + REMOVE_BATCH_SIZE));
    if (error) throw new Error(`Suppression des photos impossible : ${error.message}`);
  }
  return safePaths.length;
}

/** Durée de validité par défaut d'un lien signé (15 minutes). */
export const DEFAULT_SIGNED_URL_TTL_SECONDS = 900;
const MAX_SIGNED_URL_TTL_SECONDS = 7 * 24 * 3600;

/**
 * Liens signés temporaires vers des photos privées, dans l'ordre des chemins demandés.
 * Les chemins inconnus ou refusés par le stockage sont omis. Lève une erreur si le stockage échoue.
 */
export async function createSignedPhotoUrls(
  bucket: PhotoBucket,
  paths: string[],
  expiresInSeconds: number = DEFAULT_SIGNED_URL_TTL_SECONDS,
): Promise<string[]> {
  if (paths.length === 0) return [];
  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > MAX_SIGNED_URL_TTL_SECONDS) {
    throw new Error("Durée de validité des liens de photos invalide.");
  }
  const safePaths = paths.filter(isSafePhotoPath);
  if (safePaths.length === 0) return [];
  const { data, error } = await bucket.createSignedUrls(safePaths, expiresInSeconds);
  if (error || !data) throw new Error(`Création des liens de photos impossible : ${error?.message ?? "réponse vide"}`);
  const byPath = new Map<string, string>();
  for (const item of data) {
    if (item.path && item.signedUrl && !item.error) byPath.set(item.path, item.signedUrl);
  }
  return safePaths.flatMap((p) => {
    const url = byPath.get(p);
    return url ? [url] : [];
  });
}
