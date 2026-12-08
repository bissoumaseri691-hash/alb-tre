import type { MetadataRoute } from "next";

/**
 * Manifeste PWA (servi par Next.js à /manifest.webmanifest) : le tableau de bord
 * s'installe sur l'écran d'accueil du téléphone et s'ouvre sur le pipeline.
 *
 * Nom NEUTRE volontaire : le nom de la société est un réglage en base, alors que
 * le manifeste est généré au build et mis en cache. Pour changer le libellé de
 * l'application installée, modifier ce fichier (voir README, « Application mobile »).
 *
 * Icônes : générées par src/app/icon.tsx (/icon/192, /icon/512) et apple-icon.tsx.
 * Le proxy d'authentification doit laisser passer /manifest.webmanifest, /icon/* et
 * /apple-icon sans connexion (le navigateur les charge sans cookie de session).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Albatre — Gestion des demandes",
    short_name: "Albatre",
    description: "Demandes, devis à valider, relances et interventions, depuis le téléphone.",
    lang: "fr",
    dir: "ltr",
    start_url: "/pipeline",
    scope: "/",
    display: "standalone",
    background_color: "#f3efe7",
    // Même valeur que `--brand` dans globals.css et `themeColor` dans layout.tsx.
    theme_color: "#1c2b3a",
    categories: ["business", "productivity"],
    icons: [
      { src: "/icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
      // Fond plein et monogramme centré dans la zone de sécurité : utilisable masqué.
      { src: "/icon/512", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "À valider", short_name: "À valider", url: "/a-valider" },
      { name: "Pipeline", short_name: "Pipeline", url: "/pipeline" },
      { name: "Interventions", short_name: "Interventions", url: "/interventions" },
    ],
  };
}
