import { ImageResponse } from "next/og";
import { IconArt } from "@/components/site/icon-art";

/**
 * Icônes de l'application, générées au build (aucune image à maintenir) :
 * /icon/32 (onglet du navigateur), /icon/192 et /icon/512 (PWA, voir manifest.ts).
 * Maison Albâtre sur fond Encre (charte du dirigeant, voir src/components/site/icon-art.tsx).
 * Le fond plein et la maison centrée restent dans la zone de sécurité des icônes « maskable ».
 */

const SIZES = { "32": 32, "192": 192, "512": 512 } as const;
type IconId = keyof typeof SIZES;

function isIconId(value: string): value is IconId {
  return value in SIZES;
}

export function generateImageMetadata() {
  return (Object.keys(SIZES) as IconId[]).map((id) => ({
    id,
    contentType: "image/png",
    size: { width: SIZES[id], height: SIZES[id] },
  }));
}

export default async function Icon({ id }: { id: Promise<string | number> }) {
  const key = String(await id);
  const px = isIconId(key) ? SIZES[key] : 32;
  // Petite icône d'onglet : coins arrondis ; icônes PWA : fond plein (le système applique son masque).
  const radius = px <= 32 ? Math.round(px * 0.22) : 0;
  return new ImageResponse(
    // Onglet (32 px) : maison plus grande pour rester lisible ; PWA : marge de sécurité.
    <IconArt px={px} radius={radius} inset={px <= 32 ? 0.66 : 0.52} />,
    { width: px, height: px },
  );
}
