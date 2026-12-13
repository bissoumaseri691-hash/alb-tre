import type { EmailImage } from "./html";

/**
 * Images des emails, servies par le site depuis `public/email/` (adresses stables, hors proxy :
 * le filtre de `proxy.ts` laisse passer les .png et .jpg).
 *
 * - `logo-albatre.png` : logo de la charte (maison, nom en Sora, « Nettoyage de vitres »), rendu
 *   à 3 fois sa taille d'affichage sur une pastille blanche arrondie, pour rester visible en mode
 *   sombre. À refaire si le nom ou la signature du site changent (le nom vient des réglages).
 * - `equipe-vitres.jpg` : un laveur de l'équipe, logo Albâtre dans le dos (photo du site).
 * - `parties-communes.jpg` : vitres d'une cage d'escalier (photo du site).
 */
export function emailAssets(appUrl: string, companyName: string): {
  logo: EmailImage;
  equipe: EmailImage;
  partiesCommunes: EmailImage;
} {
  const base = `${appUrl.replace(/\/+$/, "")}/email`;
  return {
    logo: { src: `${base}/logo-albatre.png`, width: 684, height: 198, alt: companyName },
    equipe: { src: `${base}/equipe-vitres.jpg`, width: 1104, height: 690, alt: `L'équipe ${companyName} en intervention` },
    partiesCommunes: { src: `${base}/parties-communes.jpg`, width: 1062, height: 664, alt: `Lavage des vitres d'une cage d'escalier par ${companyName}` },
  };
}
