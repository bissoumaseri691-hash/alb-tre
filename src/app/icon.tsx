import { ImageResponse } from "next/og";

/**
 * Icônes de l'application, générées au build (aucune image à maintenir) :
 * /icon/32 (onglet du navigateur), /icon/192 et /icon/512 (PWA, voir manifest.ts).
 * Monogramme neutre « A » sur la couleur de l'application (même valeur que `--brand`).
 * Le fond plein et la lettre centrée (≈ 45 % de la taille) restent dans la zone de
 * sécurité des icônes « maskable ».
 */

const BRAND = "#0f766e";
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
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: BRAND,
          color: "#ffffff",
          borderRadius: radius,
          fontSize: Math.round(px * 0.6),
          fontWeight: 700,
          lineHeight: 1,
        }}
      >
        A
      </div>
    ),
    { width: px, height: px },
  );
}
