/**
 * Photo du site dans un cadre au ratio fixe (classe `aspect-*` passée par l'appelant) : la place est
 * réservée avant le chargement, donc aucun décalage de mise en page. Chargement différé (les photos
 * sont sous la ligne de flottaison), aperçu flou généré au build.
 */
import Image from "next/image";
import type { SitePhoto } from "@/content/photos";

/*
 * Largeur affichée (attribut `sizes`), pour que le navigateur télécharge la bonne taille.
 * Conteneur du site : 74rem au plus, marges de 1,25rem (mobile) à 2rem ; cartes espacées de 1,25rem.
 */
export const CARD_SIZES_THIRD = "(min-width: 74rem) 360px, (min-width: 48rem) 31vw, calc(100vw - 2.5rem)";
export const CARD_SIZES_HALF = "(min-width: 74rem) 550px, (min-width: 48rem) 47vw, calc(100vw - 2.5rem)";
export const FEATURE_SIZES = "(min-width: 74rem) 540px, (min-width: 64rem) 46vw, calc(100vw - 2.5rem)";

export function PhotoFrame({ photo, sizes, className = "" }: { photo: SitePhoto; sizes: string; className?: string }) {
  return (
    <div className={`site-photo ${className}`}>
      <Image
        src={photo.src}
        alt={photo.alt}
        fill
        sizes={sizes}
        placeholder="blur"
        className="object-cover"
        style={{ objectPosition: photo.position }}
      />
    </div>
  );
}
