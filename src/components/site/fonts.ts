import { Inter, Sora } from "next/font/google";

/**
 * Polices de la charte : Sora SemiBold (nom et titres), Inter (textes).
 * `next/font` les télécharge au build et les sert depuis le site : aucune requête vers Google
 * à l'affichage (pas de transfert d'adresse IP des visiteurs, pas de décalage de mise en page).
 */
export const sora = Sora({ subsets: ["latin"], weight: ["600"], variable: "--font-sora", display: "swap" });
export const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

/** Classes à poser sur le conteneur des pages publiques. */
export const siteFontClasses = `${sora.variable} ${inter.variable}`;
