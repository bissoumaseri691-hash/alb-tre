/**
 * Icône de l'application et du site (favicon, PWA, iOS) selon la charte Albâtre : maison claire
 * (Albâtre, toit blanc / grège, veine dorée) sur fond Encre. Rendue par `next/og` (ImageResponse) :
 * SVG en ligne, styles en ligne uniquement.
 *
 * `inset` : part de la largeur occupée par la maison (zone de sécurité des icônes « maskable »).
 */
export const ICON_BACKGROUND = "#1C2B3A";

export function IconArt({ px, radius, inset = 0.56 }: { px: number; radius: number; inset?: number }) {
  const w = Math.round(px * inset);
  const h = Math.round((w * 281) / 268);
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: ICON_BACKGROUND,
        borderRadius: radius,
      }}
    >
      <svg width={w} height={h} viewBox="0 0 268 281" xmlns="http://www.w3.org/2000/svg">
        <polygon points="0,105 134,0 134,105" fill="#FFFFFF" />
        <polygon points="134,0 268,105 134,105" fill="#DDD6C8" />
        <rect x="0" y="105" width="268" height="176" fill="#F3EFE7" />
        <path d="M0 231 C 62 222, 104 199, 152 182 S 236 158, 268 154" fill="none" stroke="#C9A46B" strokeWidth="14" />
      </svg>
    </div>
  );
}
