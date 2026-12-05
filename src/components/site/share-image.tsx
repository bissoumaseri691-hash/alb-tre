/**
 * Image de partage (réseaux sociaux, messageries) aux couleurs d'Albâtre, rendue par `next/og` :
 * styles en ligne uniquement. Le nom et les textes viennent des réglages et du contenu.
 */
import { ImageResponse } from "next/og";

export const SHARE_IMAGE_SIZE = { width: 1200, height: 630 };

export function renderShareImage({ name, title, subtitle }: { name: string; title: string; subtitle: string | null }) {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "#1C2B3A",
          color: "#F3EFE7",
          padding: "72px 80px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          <svg width={64} height={67} viewBox="0 0 268 281" xmlns="http://www.w3.org/2000/svg">
            <polygon points="0,105 134,0 134,105" fill="#FFFFFF" />
            <polygon points="134,0 268,105 134,105" fill="#DDD6C8" />
            <rect x="0" y="105" width="268" height="176" fill="#F3EFE7" />
            <path d="M0 231 C 62 222, 104 199, 152 182 S 236 158, 268 154" fill="none" stroke="#C9A46B" strokeWidth="14" />
          </svg>
          <div style={{ display: "flex", fontSize: 34, letterSpacing: 8, textTransform: "uppercase", fontWeight: 600 }}>{name}</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
          <div style={{ display: "flex", fontSize: title.length > 34 ? 64 : 76, fontWeight: 700, lineHeight: 1.08, maxWidth: 1000 }}>{title}</div>
          <div style={{ display: "flex", width: 96, height: 4, background: "#C9A46B" }} />
          {subtitle ? <div style={{ display: "flex", fontSize: 34, color: "#D9D3C7" }}>{subtitle}</div> : null}
        </div>
        <div style={{ display: "flex", fontSize: 28, color: "#C9A46B" }}>Devis gratuit · photos bienvenues</div>
      </div>
    ),
    SHARE_IMAGE_SIZE,
  );
}
