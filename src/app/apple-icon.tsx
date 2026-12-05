import { ImageResponse } from "next/og";

/**
 * Icône d'écran d'accueil iOS (180 × 180, fond plein : iOS arrondit lui-même les coins).
 * Même monogramme neutre que src/app/icon.tsx.
 */

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#0f766e",
          color: "#ffffff",
          fontSize: 108,
          fontWeight: 700,
          lineHeight: 1,
        }}
      >
        A
      </div>
    ),
    { ...size },
  );
}
