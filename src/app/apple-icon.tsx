import { ImageResponse } from "next/og";
import { IconArt } from "@/components/site/icon-art";

/**
 * Icône d'écran d'accueil iOS (180 × 180, fond plein : iOS arrondit lui-même les coins).
 * Même monogramme neutre que src/app/icon.tsx.
 */

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(<IconArt px={size.width} radius={0} inset={0.56} />,
    { ...size },
  );
}
