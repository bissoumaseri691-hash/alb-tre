/**
 * Photos du site : l'équipe en intervention (fournies par le dirigeant les 5 et 7 décembre 2026).
 *
 * Fichiers dans `src/assets/site/` : recadrés, sans métadonnées (ni lieu ni appareil).
 * `next/image` les sert en WebP à la taille affichée, avec un aperçu flou pendant le chargement.
 * Une photo par prestation de vitres : cartes de l'accueil et des communes, page de la prestation.
 * Accueil d'une société de vitres : une photo en haut de page, une autre dans la zone d'intervention.
 * Textes alternatifs descriptifs, sans nom de société (il vient des réglages).
 */
import type { StaticImageData } from "next/image";
import type { ServiceKey } from "@/lib/domain";
import bureaux from "@/assets/site/vitres-bureaux.jpg";
import raclette from "@/assets/site/hero-vitres-raclette.jpg";
import maison from "@/assets/site/vitres-maison.jpg";
import facade from "@/assets/site/vitres-perche-facade.jpg";
import verriere from "@/assets/site/vitres-verriere.jpg";

export type SitePhoto = {
  src: StaticImageData;
  alt: string;
  /** Point à garder visible quand le cadre recadre la photo (`object-position`). */
  position: string;
};

export const SITE_PHOTOS = {
  maison: {
    src: maison,
    alt: "Laveur de vitres en tenue, perche télescopique en main, devant les fenêtres d'une maison",
    position: "50% 60%",
  },
  bureaux: {
    src: bureaux,
    alt: "Laveur de vitres raclant une paroi en verre dans le hall d'un immeuble de bureaux",
    position: "50% 25%",
  },
  verriere: {
    src: verriere,
    alt: "Laveur de vitres nettoyant une grande verrière à la perche et à la brosse",
    position: "50% 50%",
  },
  // Pastille du logo incrustée en bas à droite : retirée du fichier (recadrage).
  raclette: {
    src: raclette,
    alt: "Laveur de vitres en tenue de travail, de dos, passant la raclette sur une grande fenêtre",
    position: "50% 62%",
  },
  facade: {
    src: facade,
    alt: "Laveur de vitres lavant à la perche télescopique les hautes vitres d'une façade",
    position: "50% 55%",
  },
} as const satisfies Record<string, SitePhoto>;

/**
 * Visuel du bandeau cookies (société de vitres) : la photo à la perche, cadrée sur la personne et
 * le logo de sa tenue. `band` : cadrage du bandeau large (ordinateur) ; `thumb` : vignette carrée
 * du téléphone, agrandie autour d'un point (la photo entière y serait illisible).
 */
export type ConsentPhoto = { src: StaticImageData; band: string; thumb: { position: string; origin: string; scale: number } };

export const CONSENT_PHOTO: ConsentPhoto = {
  src: facade,
  band: "50% 57%",
  thumb: { position: "50% 56%", origin: "90% 56%", scale: 2.4 },
};

/** Accueil d'une société de vitres : haut de page et zone d'intervention. */
export const HOME_PHOTOS = { hero: SITE_PHOTOS.raclette, zone: SITE_PHOTOS.facade } as const;

const BY_SERVICE: Partial<Record<ServiceKey, SitePhoto>> = {
  vitres: SITE_PHOTOS.maison,
  vitres_professionnels: SITE_PHOTOS.bureaux,
  vitres_copropriete: SITE_PHOTOS.verriere,
};

/** Photo d'une prestation, ou null si elle n'en a pas (prestations hors vitres). */
export function photoForService(service: ServiceKey): SitePhoto | null {
  return BY_SERVICE[service] ?? null;
}

/**
 * Photos d'une liste de cartes : toutes ou aucune, pour ne jamais aligner des cartes avec et
 * sans photo (cas d'un catalogue qui mélange vitres et autres prestations).
 */
export function photosForCards(services: readonly ServiceKey[]): SitePhoto[] | null {
  const photos = services.map(photoForService);
  return photos.length > 0 && photos.every((p) => p !== null) ? photos : null;
}
