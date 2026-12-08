import { Fraunces, Inter, Sora } from "next/font/google";

/**
 * Polices de la charte : Sora SemiBold (nom du logo), Fraunces (titres, choisie par le dirigeant
 * le 7 décembre 2026 ; axe de taille optique : plus fine en grand), Inter (textes).
 * `next/font` les télécharge au build et les sert depuis le site : aucune requête vers Google
 * à l'affichage (pas de transfert d'adresse IP des visiteurs, pas de décalage de mise en page).
 */
export const sora = Sora({ subsets: ["latin"], weight: ["600"], variable: "--font-sora", display: "swap" });
export const fraunces = Fraunces({ subsets: ["latin"], axes: ["opsz"], variable: "--font-fraunces", display: "swap" });
export const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

/** Classes posées sur <html> (mise en page racine) : site, tableau de bord et connexion partagent les polices. */
export const siteFontClasses = `${sora.variable} ${fraunces.variable} ${inter.variable}`;
