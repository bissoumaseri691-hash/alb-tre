/**
 * Vidéos de l'accueil : le lavage de vitres geste par geste (section « En vidéo »).
 *
 * Clips tournés par d'autres laveurs de vitres, utilisés avec leur autorisation (déclaration du
 * dirigeant, 7 décembre 2026) : le site les présente comme des vidéos d'illustration, jamais
 * comme les chantiers de la société (pratique commerciale trompeuse sinon).
 *
 * Fichiers dans `public/videos/` : verticaux (9:16), courts (7 à 8 s, lus en boucle), SANS PISTE
 * AUDIO (le son d'origine est retiré, pas seulement coupé à la lecture), H.264 360 x 640 sans
 * métadonnées (ni lieu ni appareil), environ 2 Mo chacun, avec une image d'attente JPEG. Montés
 * avec `scripts/clip-video.swift` (AVFoundation, macOS) : piste vidéo seule, extrait choisi,
 * préréglage 640x480, démarrage rapide. Ils ne se chargent que lorsqu'ils arrivent à l'écran.
 * Textes sans nom de société (il vient des réglages). Liste vide : la section n'est pas affichée.
 */

export type SiteVideo = {
  /** Chemin public de la vidéo MP4 (`/videos/…`). */
  src: string;
  /** Image affichée avant la lecture (`/videos/…jpg`). */
  poster: string;
  /** Nom du geste, affiché sous la vidéo. */
  title: string;
  /** Une phrase sur ce que fait le geste pour le client. */
  caption: string;
  /** Description de ce qu'on voit, pour les lecteurs d'écran. */
  alt: string;
};

export const SITE_VIDEOS: readonly SiteVideo[] = [
  {
    src: "/videos/vitres-mouiller.mp4",
    poster: "/videos/vitres-mouiller.jpg",
    title: "On mouille",
    caption: "Le mouilleur couvre toute la vitre de produit, en grands gestes, pour décoller la saleté.",
    alt: "Derrière une baie vitrée, un laveur passe un mouilleur vert en grands cercles, la mousse blanche couvre le verre",
  },
  {
    src: "/videos/vitres-racler.mp4",
    poster: "/videos/vitres-racler.jpg",
    title: "On racle",
    caption: "Une passe de raclette, bande par bande : la mousse part, le verre reste net.",
    alt: "Gros plan d'un laveur qui tire une raclette sur une grande vitre couverte de mousse, le ciel bleu apparaît derrière",
  },
  {
    src: "/videos/vitres-perche.mp4",
    poster: "/videos/vitres-perche.jpg",
    title: "En hauteur, à la perche",
    caption: "Les vitres hautes se lavent depuis le sol, avec une perche télescopique.",
    alt: "Vue à la première personne : une perche jaune guide une raclette sur une haute fenêtre couverte de mousse",
  },
  {
    src: "/videos/vitres-finition.mp4",
    poster: "/videos/vitres-finition.jpg",
    title: "Finition au détail",
    caption: "Les bas de vitre et les bords sont repris un à un, pour un verre sans trace.",
    alt: "En contre-jour, un laveur accroupi reprend à la raclette le bas d'une grande baie vitrée donnant sur une piscine",
  },
];

/** Mention affichée sous les vidéos. */
export const VIDEO_CREDIT = "Vidéos d'illustration, tournées par des laveurs de vitres qui nous ont autorisés à les utiliser.";
