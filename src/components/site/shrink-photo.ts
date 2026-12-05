/**
 * Réduction des photos DANS LE NAVIGATEUR avant l'envoi : une photo de téléphone pèse souvent
 * 3 à 6 Mo, alors que l'envoi entier est limité à 4 Mo (limite de l'hébergeur, voir
 * SITE_FORM_PHOTOS_MAX_TOTAL_BYTES). Redimensionnée à 1 600 px en JPEG, elle passe sous 500 Ko
 * en restant lisible pour chiffrer.
 *
 * En cas d'échec (format que le navigateur ne sait pas lire, comme le HEIC hors Safari), la
 * photo d'origine est gardée : le serveur refait de toute façon tous les contrôles.
 */

const MAX_SIDE_PX = 1600;
const JPEG_QUALITY = 0.82;
/** En dessous, une photo JPEG est gardée telle quelle. */
const KEEP_BELOW_BYTES = 700 * 1024;

export async function shrinkPhoto(file: File): Promise<File> {
  if (file.type === "image/jpeg" && file.size <= KEEP_BELOW_BYTES) return file;
  if (typeof createImageBitmap !== "function") return file;
  try {
    // Orientation de l'appareil photo (EXIF) appliquée par défaut.
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE_PX / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      return file;
    }
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
    if (!blob || blob.size >= file.size) return file;
    const base = file.name.replace(/\.[^.]*$/, "") || "photo";
    return new File([blob], `${base}.jpg`, { type: "image/jpeg", lastModified: file.lastModified });
  } catch {
    return file;
  }
}

/**
 * Remplace la sélection d'un champ fichier (les photos réduites partent avec le formulaire).
 * Faux si le navigateur ne le permet pas : la sélection d'origine reste alors en place.
 */
export function replaceInputFiles(input: HTMLInputElement, files: File[]): boolean {
  try {
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    input.files = transfer.files;
    return true;
  } catch {
    return false;
  }
}
